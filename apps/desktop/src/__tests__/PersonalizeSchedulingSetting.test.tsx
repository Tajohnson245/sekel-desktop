// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

// SEKEL-170: Settings → Study "Personalize scheduling" card.

const { StubButton } = vi.hoisted(() => ({
    StubButton: ({ children, isLoading: _l, variant: _v, size: _s, ...rest }: Record<string, unknown> & { children?: import('react').ReactNode }) => (
        <button type="button" {...rest}>{children}</button>
    ),
}));
// The shared package's source isn't JSX-transformed for vitest.
vi.mock('@sekel/components', () => ({ Button: StubButton }));

vi.mock('../stores/authStore', () => ({
    useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u' } }),
}));
vi.mock('../stores/profileStore', () => ({
    useProfileStore: Object.assign((sel: (s: unknown) => unknown) => sel({ profile: null }), { getState: () => ({ profile: null }), subscribe: () => () => {} }),
}));
const prefs: { personalizedFsrs: unknown; setPersonalizedFsrs: ReturnType<typeof vi.fn> } = { personalizedFsrs: null, setPersonalizedFsrs: vi.fn() };
vi.mock('../stores/uiPrefsStore', () => ({
    useUiPrefsStore: (sel: (s: unknown) => unknown) => sel(prefs),
}));
const h = vi.hoisted(() => ({ status: null as unknown, run: null as unknown as import('vitest').Mock<(...a: unknown[]) => unknown> }));
vi.mock('../hooks/useFsrsPersonalization', async () => {
    const { create } = await import('zustand');
    const { vi: v } = await import('vitest');
    h.run = v.fn();
    return {
        useFsrsStatus: () => ({ data: h.status }),
        useFsrsJobStore: create(() => ({ running: false, progress: null, outcome: null, error: null, background: false })),
        runFsrsOptimization: (...a: unknown[]) => h.run(...a),
    };
});
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        i18n: { language: 'en' },
        t: (k: string, o?: Record<string, unknown>) => {
            if (!o) return k;
            return `${k}[${Object.entries(o).map(([n, v]) => `${n}=${String(v)}`).join(';')}]`;
        },
    }),
}));

import { PersonalizeSchedulingSetting } from '../components/Profile/sections/PersonalizeSchedulingSetting';
import { useFsrsJobStore } from '../hooks/useFsrsPersonalization';

const metrics = (ll: number, rm: number, n: number) => ({ logLoss: ll, rmseBins: rm, count: n });

beforeEach(() => {
    vi.clearAllMocks();
    prefs.personalizedFsrs = null;
    h.status = { eligible: false, reviewCount: 95, cardCount: 40, targetCount: 4, reviewsNeeded: 305, cardsNeeded: 10 };
    useFsrsJobStore.setState({ running: false, progress: null, outcome: null, error: null, background: false });
});
afterEach(() => cleanup());

describe('PersonalizeSchedulingSetting', () => {
    it('explains what is missing and keeps Optimize disabled on a small history', () => {
        render(<PersonalizeSchedulingSetting />);
        expect(screen.getByTestId('fsrs-status').textContent).toContain('fsrs_personalize.status_default');
        expect(screen.getByTestId('fsrs-locked').textContent).toContain('fsrs_personalize.locked[count=305]');
        expect(screen.getByTestId('fsrs-locked').textContent).toContain('fsrs_personalize.locked_cards[min=50;n=40]');
        expect((screen.getByTestId('fsrs-optimize') as HTMLButtonElement).disabled).toBe(true);
        expect(screen.queryByTestId('fsrs-reset')).toBeNull();
    });

    it('Optimize now runs the job, shows progress, then the result with both scores', () => {
        h.status = { eligible: true, reviewCount: 1500, cardCount: 200, targetCount: 1300, reviewsNeeded: 0, cardsNeeded: 0 };
        render(<PersonalizeSchedulingSetting />);
        fireEvent.click(screen.getByTestId('fsrs-optimize'));
        expect(h.run).toHaveBeenCalledWith('u');

        act(() => { useFsrsJobStore.setState({ running: true, progress: { phase: 'fitting', fraction: 0.3 } }); });
        expect(screen.getByTestId('fsrs-progress').textContent).toContain('fsrs_personalize.phase_fitting');
        expect(screen.getByTestId('fsrs-progress').textContent).toContain('30%');

        act(() => {
            useFsrsJobStore.setState({
                running: false, progress: null,
                outcome: { status: 'adopted', eligibility: h.status, w: [], defaults: metrics(0.41, 0.08, 260), fitted: metrics(0.38, 0.06, 260), durationMs: 400 } as never,
            });
        });
        expect(screen.getByTestId('fsrs-result').textContent).toBe('fsrs_personalize.result_adopted[pct=25]');
        expect(screen.getByTestId('fsrs-metric-ll-default').textContent).toBe('0.410');
        expect(screen.getByTestId('fsrs-metric-ll-yours').textContent).toBe('0.380');
    });

    it('says so when the defaults stay', () => {
        h.status = { eligible: true, reviewCount: 1500, cardCount: 200, targetCount: 1300, reviewsNeeded: 0, cardsNeeded: 0 };
        useFsrsJobStore.setState({
            outcome: { status: 'not_better', eligibility: h.status, w: null, defaults: metrics(0.30, 0.05, 200), fitted: metrics(0.31, 0.05, 200), durationMs: 1 } as never,
        });
        render(<PersonalizeSchedulingSetting />);
        expect(screen.getByTestId('fsrs-result').textContent).toBe('fsrs_personalize.result_not_better');
    });

    it('personalized: shows the date and review count, saved scores, and Reset to defaults', () => {
        prefs.personalizedFsrs = {
            version: 1, w: [], created_at: '2026-11-20T12:00:00.000Z', review_count: 1513, card_count: 200,
            metrics: { default: { log_loss: 0.43, rmse_bins: 0.08 }, personalized: { log_loss: 0.4, rmse_bins: 0.05 }, holdout_reviews: 262 },
        };
        render(<PersonalizeSchedulingSetting />);
        expect(screen.getByTestId('fsrs-status').textContent).toMatch(/fsrs_personalize\.status_personalized\[date=.*2026;n=1,513\]/);
        expect(screen.getByTestId('fsrs-metric-ll-yours').textContent).toBe('0.400');
        expect(screen.getByTestId('fsrs-optimize').textContent).toBe('fsrs_personalize.reoptimize');
        fireEvent.click(screen.getByTestId('fsrs-reset'));
        expect(prefs.setPersonalizedFsrs).toHaveBeenCalledWith(null);
    });
});
