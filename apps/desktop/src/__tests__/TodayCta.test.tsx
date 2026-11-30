// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { TodayStudyPlan } from '../hooks/useTodayStudyPlan';

const nav = {
    goToCrossDeckSession: vi.fn(),
    goToPlan: vi.fn(),
    goToDecks: vi.fn(),
};
vi.mock('../hooks/useAppNavigation', () => ({ useAppNavigation: () => nav }));
const dueTomorrow = { value: 18 as number | undefined };
vi.mock('../hooks/useDecks', () => ({ useDueInWindow: () => ({ data: dueTomorrow.value }) }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) => {
            if (!o) return k;
            const vals = Object.entries(o).filter(([n]) => n !== 'defaultValue').map(([n, v]) => `${n}=${String(v)}`);
            return vals.length ? `${k}[${vals.join(';')}]` : k;
        },
    }),
}));

import TodayCta from '../components/Study/TodayCta';

function plan(overrides: Partial<TodayStudyPlan> = {}): TodayStudyPlan {
    return {
        scope: 'plan', hasPlan: true, planDeckIds: ['d1'], scopeDeckIds: ['d1'],
        scopedDecks: [{ id: 'd1', name: 'Deck' } as TodayStudyPlan['scopedDecks'][number]],
        planScoped: true, newDoneToday: 0, planNewTarget: 10, globalNewRemaining: 10,
        totalNew: 10, totalLearning: 2, totalReview: 45, dueCount: 57, estMinutes: 14,
        perDeckActionable: {}, unseenNew: 100, caughtUp: false, isLoading: false,
        ...overrides,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    dueTomorrow.value = 18;
});
afterEach(() => cleanup());

describe('TodayCta', () => {
    it('offers one primary "Review N cards · ~M min" that starts the plan-scoped session', () => {
        render(<TodayCta plan={plan()} />);
        const start = screen.getByTestId('today-cta-start');
        expect(start.textContent).toBe('todayCta.review_n[count=57;min=14]');
        fireEvent.click(start);
        expect(nav.goToCrossDeckSession).toHaveBeenCalledWith({ scope: 'plan' });
    });

    it('offers Quick 5 (the 20 most urgent cards) when the queue is longer than that', () => {
        render(<TodayCta plan={plan({ scope: 'all' })} />);
        const quick = screen.getByTestId('today-cta-quick');
        expect(quick.textContent).toBe('todayCta.quick[min=5]');
        fireEvent.click(quick);
        expect(nav.goToCrossDeckSession).toHaveBeenCalledWith({ scope: 'all', limit: 20 });
    });

    it('drops Quick 5 when the whole queue is already that short', () => {
        render(<TodayCta plan={plan({ dueCount: 20, estMinutes: 5 })} />);
        expect(screen.queryByTestId('today-cta-quick')).toBeNull();
    });

    it('says "You\'re caught up" and points at new cards when some are left to introduce', () => {
        render(<TodayCta plan={plan({ caughtUp: true, dueCount: 0, totalNew: 0, totalReview: 0, totalLearning: 0 })} />);
        expect(screen.getByTestId('today-cta').getAttribute('data-state')).toBe('caught-up');
        expect(screen.getByText('todayCta.caught_up')).toBeTruthy();
        fireEvent.click(screen.getByTestId('today-cta-study-new'));
        expect(nav.goToPlan).toHaveBeenCalled();
        expect(screen.queryByTestId('today-cta-start')).toBeNull();
    });

    it('offers a preview of tomorrow when there are no new cards left either', () => {
        render(<TodayCta plan={plan({ caughtUp: true, dueCount: 0, totalNew: 0, totalReview: 0, totalLearning: 0, unseenNew: 0, hasPlan: false })} />);
        expect(screen.queryByTestId('today-cta-study-new')).toBeNull();
        fireEvent.click(screen.getByTestId('today-cta-preview-tomorrow'));
        expect(screen.getByTestId('today-cta-tomorrow').textContent).toBe('todayCta.due_tomorrow[count=18;min=5]');
    });

    it('lets cards still on learning steps finish from the caught-up state', () => {
        render(<TodayCta plan={plan({ caughtUp: true, dueCount: 3, totalNew: 0, totalReview: 0, totalLearning: 3 })} />);
        fireEvent.click(screen.getByTestId('today-cta-finish-learning'));
        expect(nav.goToCrossDeckSession).toHaveBeenCalledWith({ scope: 'plan' });
    });

    it('renders nothing while loading or with no decks', () => {
        const { container, rerender } = render(<TodayCta plan={plan({ isLoading: true })} />);
        expect(container.innerHTML).toBe('');
        rerender(<TodayCta plan={plan({ scopedDecks: [] })} />);
        expect(container.innerHTML).toBe('');
    });
});
