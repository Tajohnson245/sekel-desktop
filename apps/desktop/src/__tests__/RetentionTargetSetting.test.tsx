// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

// SEKEL-163: memory-target slider — live workload preview, delta vs 90%,
// debounced save, exam-stretch hint.

vi.mock('../stores/authStore', () => ({
    useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u' } }),
}));
vi.mock('../stores/profileStore', () => ({
    useProfileStore: (sel: (s: unknown) => unknown) => sel({ profile: { daily_new_limit: 15 } }),
}));
const prefs = { desiredRetention: 0.9, setDesiredRetention: vi.fn() };
vi.mock('../stores/uiPrefsStore', () => ({
    useUiPrefsStore: (sel: (s: unknown) => unknown) => sel(prefs),
}));
vi.mock('../hooks/usePlan', () => ({ useEffectivePlan: () => ({ effectiveNewPerDay: null }) }));
const exam = { date: '9999-12-31' };
vi.mock('../hooks/useExamProfile', () => ({ useExamProfile: () => ({ data: { exam_date: exam.date } }) }));
const workload = vi.fn();
vi.mock('../hooks/useStatistics', () => ({
    useWorkloadPreview: (_u: string, retentions: number[], newPerDay: number) => workload(retentions, newPerDay),
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) => {
            if (!o) return k;
            return `${k}[${Object.entries(o).map(([n, v]) => `${n}=${String(v)}`).join(';')}]`;
        },
    }),
}));

import { RetentionTargetSetting } from '../components/Profile/sections/RetentionTargetSetting';

const perDay: Record<string, number> = { '0.85': 10, '0.9': 12, '0.93': 14, '0.95': 15 };
function fakeWorkload(retentions: number[]) {
    return {
        data: retentions.map((r) => ({ retention: r, perDay: perDay[String(r)], totalReviews: perDay[String(r)] * 30, days: 30, cardsSimulated: 40 })),
        isFetching: false,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    prefs.desiredRetention = 0.9;
    exam.date = '9999-12-31';
    workload.mockImplementation(fakeWorkload);
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('RetentionTargetSetting', () => {
    it('shows the simulated reviews/day for the saved target, at the user\'s new-card pace', () => {
        render(<RetentionTargetSetting />);
        expect(screen.getByTestId('desired-retention-value').textContent).toBe('90%');
        expect(screen.getByTestId('workload-preview').textContent).toContain('retention.preview_per_day[n=12;days=30]');
        expect(workload).toHaveBeenLastCalledWith([0.9], 15);
    });

    it('moving to 95% previews the higher workload with the delta vs 90%, then saves once settled', () => {
        render(<RetentionTargetSetting />);
        fireEvent.change(screen.getByTestId('desired-retention-slider'), { target: { value: '0.95' } });
        expect(screen.getByTestId('desired-retention-value').textContent).toBe('95%');
        expect(prefs.setDesiredRetention).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(350); });
        expect(prefs.setDesiredRetention).toHaveBeenCalledWith(0.95);
        expect(workload).toHaveBeenLastCalledWith([0.95, 0.9], 15);
        const text = screen.getByTestId('workload-preview').textContent;
        expect(text).toContain('retention.preview_per_day[n=15;days=30]');
        expect(text).toContain('retention.delta_more[pct=25;base=90]');
    });

    it('hints at 92–93% only within 30 days of the exam and below 92%', () => {
        const soon = new Date();
        soon.setDate(soon.getDate() + 10);
        exam.date = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
        const { unmount } = render(<RetentionTargetSetting />);
        expect(screen.getByTestId('retention-exam-hint').textContent).toContain('retention.exam_hint[days=10]');
        unmount();
        prefs.desiredRetention = 0.93;
        render(<RetentionTargetSetting />);
        expect(screen.queryByTestId('retention-exam-hint')).toBeNull();
    });
});
