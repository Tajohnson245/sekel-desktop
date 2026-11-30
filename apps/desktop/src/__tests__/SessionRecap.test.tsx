// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { RatingLogEntry } from '../lib/sessionRecap';

// ── Mocks: the data hooks the recap reads, so the test drives its states. ──
const state = {
    decks: [{ id: 'd1', name: 'Cardio' }, { id: 'd2', name: 'Renal' }],
    systemBreakdown: [] as { systemKey: string; systemLabel: string; missCount: number }[],
    todayDue: 12,
    todayLoading: false,
    dueTomorrow: 30 as number | undefined,
    deckStats: new Map<string, { newCount: number; learningCount: number; reviewCount: number }>(),
};
const breakdownCalls: unknown[][] = [];

vi.mock('../hooks/useDecks', () => ({
    useDecks: () => ({ data: state.decks }),
    useDueInWindow: () => ({ data: state.dueTomorrow }),
}));
vi.mock('../hooks/useDeckDueCounts', () => ({
    useDeckDueCounts: () => ({ byDeck: state.deckStats, isLoading: false }),
}));
vi.mock('../hooks/useStatistics', () => ({
    useSessionClassificationBreakdown: (...args: unknown[]) => {
        breakdownCalls.push(args);
        return { data: state.systemBreakdown };
    },
}));
vi.mock('../hooks/useTodayStudyPlan', () => ({
    useTodayStudyPlan: () => ({ dueCount: state.todayDue, isLoading: state.todayLoading }),
}));
vi.mock('../stores/authStore', () => ({
    useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'user-1' } }),
}));
vi.mock('../components/UI', () => ({
    Button: ({ children, onClick, disabled, ...rest }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; 'data-testid'?: string }) => (
        <button onClick={onClick} disabled={disabled} data-testid={rest['data-testid']}>{children}</button>
    ),
    SessionAnalytics: () => <div data-testid="analytics-details" />,
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        // key + interpolation values, so assertions can see what was passed.
        t: (k: string, o?: Record<string, unknown>) => {
            if (!o) return k;
            const vals = Object.entries(o).filter(([n]) => n !== 'defaultValue').map(([n, v]) => `${n}=${String(v)}`);
            return vals.length ? `${k}[${vals.join(';')}]` : k;
        },
    }),
}));

import SessionRecap, { type SessionRecapProps } from '../components/Study/SessionRecap';

const entry = (cardId: string, deckId: string, rating: RatingLogEntry['rating'], practice = false): RatingLogEntry =>
    ({ cardId, deckId, rating, durationMs: 30_000, practice });

const LOG: RatingLogEntry[] = [
    entry('a', 'd1', 'good'),
    entry('b', 'd2', 'again'),
    entry('c', 'd2', 'again'),
    entry('d', 'd1', 'good'),
];

function props(overrides: Partial<SessionRecapProps> = {}): SessionRecapProps {
    return {
        source: { kind: 'cross-deck', scope: 'plan', deckIds: null, mode: 'due', systemKeys: [] },
        title: 'Quick 5',
        variant: 'quick',
        sessionId: 'session-1',
        log: LOG,
        onDone: vi.fn(),
        onKeepGoing: vi.fn(),
        onReviewMisses: vi.fn(),
        ...overrides,
    };
}

beforeEach(() => {
    localStorage.clear();
    breakdownCalls.length = 0;
    Object.assign(state, {
        systemBreakdown: [], todayDue: 12, todayLoading: false, dueTomorrow: 30, deckStats: new Map(),
    });
});
afterEach(() => cleanup());

describe('SessionRecap', () => {
    it('summarises the session: reviewed, time, session accuracy, Again count', () => {
        render(<SessionRecap {...props()} />);
        expect(screen.getByText('recap.title_quick')).toBeTruthy();
        expect(screen.getByTestId('recap-reviewed').textContent).toBe('4');
        expect(screen.getByTestId('recap-accuracy').textContent).toBe('50%');
        expect(screen.getByTestId('recap-again').textContent).toBe('2');
        // 4 × 30 s = 2 min
        expect(screen.getByText('recap.minutes_value[count=2]')).toBeTruthy();
        expect(screen.getByText('study.footer.accuracy')).toBeTruthy();
    });

    it('answers "where to next": weakest deck, due tomorrow, misses and keep going', () => {
        const p = props();
        render(<SessionRecap {...p} />);
        expect(screen.getByTestId('recap-weakest').textContent).toContain('recap.weakest_deck[name=Renal;count=2]');
        expect(screen.getByTestId('recap-tomorrow').textContent).toContain('recap.tomorrow_value[count=30;min=8]');

        fireEvent.click(screen.getByTestId('recap-review-misses'));
        expect(p.onReviewMisses).toHaveBeenCalledWith(['b', 'c']);
        expect(screen.getByTestId('recap-review-misses').textContent).toBe('recap.review_misses[count=2]');

        fireEvent.click(screen.getByTestId('recap-keep-going'));
        expect(p.onKeepGoing).toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('recap-done'));
        expect(p.onDone).toHaveBeenCalled();
    });

    it('names the weakest blueprint system when the misses are classified', () => {
        state.systemBreakdown = [
            { systemKey: 'renal', systemLabel: 'Renal & Urinary', missCount: 2 },
            { systemKey: 'cardio', systemLabel: 'Cardiovascular', missCount: 1 },
        ];
        render(<SessionRecap {...props()} />);
        expect(screen.getByTestId('recap-weakest').textContent).toContain('recap.weakest_system[name=Renal & Urinary;count=2]');
        expect(breakdownCalls[0]).toEqual(['session-1', true]);
    });

    it('hides misses / weakest area / keep going when there is nothing to act on', () => {
        state.todayDue = 0;
        render(<SessionRecap {...props({ log: [entry('a', 'd1', 'good')], variant: 'standard' })} />);
        expect(screen.getByText('recap.title')).toBeTruthy();
        expect(screen.queryByTestId('recap-review-misses')).toBeNull();
        expect(screen.queryByTestId('recap-weakest')).toBeNull();
        expect(screen.queryByTestId('recap-keep-going')).toBeNull();
        expect(screen.getByTestId('recap-done')).toBeTruthy();
    });

    it('uses the deck\'s own counts for "keep going" after a single-deck session', () => {
        state.todayDue = 0;
        state.deckStats.set('d1', { newCount: 1, learningCount: 2, reviewCount: 0 });
        render(<SessionRecap {...props({ source: { kind: 'deck', deckId: 'd1', mode: 'due', systemKeys: [] }, variant: 'standard' })} />);
        expect(screen.getByTestId('recap-keep-going').textContent).toBe('recap.keep_going[count=3]');
    });

    it('says a practice-only pass left the schedule alone, and hides session details without a session', () => {
        render(<SessionRecap {...props({
            variant: 'misses', sessionId: null, log: [entry('b', 'd2', 'good', true)],
        })} />);
        expect(screen.getByText('recap.title_misses')).toBeTruthy();
        expect(screen.getByTestId('recap-practice-note')).toBeTruthy();
        expect(screen.queryByText('recap.details')).toBeNull();
    });

    it('saves an optional reflection locally and shows it at the next recap', () => {
        const { unmount } = render(<SessionRecap {...props()} />);
        expect(screen.queryByTestId('recap-previous-reflection')).toBeNull();
        const save = screen.getByTestId('recap-reflection-save') as HTMLButtonElement;
        expect(save.disabled).toBe(true);
        fireEvent.change(screen.getByTestId('recap-reflection-input'), { target: { value: 'Read the stem twice' } });
        fireEvent.click(save);
        expect(screen.getByTestId('recap-reflection-saved')).toBeTruthy();
        unmount();

        render(<SessionRecap {...props()} />);
        expect(screen.getByTestId('recap-previous-reflection').textContent).toBe('recap.reflection_previous[text=Read the stem twice]');
    });

    it('never blocks leaving: Done works with the reflection left empty', () => {
        const p = props();
        render(<SessionRecap {...p} />);
        fireEvent.click(screen.getByTestId('recap-done'));
        expect(p.onDone).toHaveBeenCalledTimes(1);
    });

    it('shows the detailed charts on demand', () => {
        render(<SessionRecap {...props()} />);
        expect(screen.queryByTestId('analytics-details')).toBeNull();
        fireEvent.click(screen.getByText('recap.details'));
        expect(screen.getByTestId('analytics-details')).toBeTruthy();
    });
});

describe('SessionRecap session goal (SEKEL-167)', () => {
    it('acknowledges a met goal calmly', () => {
        const goal = { reviews: 3, newCards: 1 };
        render(<SessionRecap {...props({ goal, goalProgress: { reviewsDone: 3, newDone: 1, done: 4, total: 4, fraction: 1, met: true } })} />);
        const met = screen.getByTestId('recap-goal-met');
        expect(met.getAttribute('role')).toBe('status');
        expect(met.textContent).toContain('focus.goal.met_title');
        expect(met.textContent).toContain('focus.goal.met_body_new[reviews=3;count=1]');
        expect(screen.queryByTestId('recap-goal-partial')).toBeNull();
    });

    it('reports partial progress without the celebration', () => {
        const goal = { reviews: 10, newCards: 0 };
        render(<SessionRecap {...props({ goal, goalProgress: { reviewsDone: 4, newDone: 0, done: 4, total: 10, fraction: 0.4, met: false } })} />);
        expect(screen.queryByTestId('recap-goal-met')).toBeNull();
        expect(screen.getByTestId('recap-goal-partial').textContent).toContain('focus.goal.partial[done=4;total=10]');
    });

    it('shows nothing goal-related when no goal was set', () => {
        render(<SessionRecap {...props()} />);
        expect(screen.queryByTestId('recap-goal-met')).toBeNull();
        expect(screen.queryByTestId('recap-goal-partial')).toBeNull();
    });
});

describe('SessionRecap confident misses (SEKEL-168)', () => {
    it('names the confident misses and how the re-checks went', () => {
        const log: RatingLogEntry[] = [
            { ...entry('a', 'd1', 'again'), confidence: 1 },
            { ...entry('b', 'd1', 'again'), confidence: 1 },
            entry('c', 'd1', 'good'),
            { ...entry('a', 'd1', 'good', true), recheck: true },
            { ...entry('b', 'd1', 'good', true), recheck: true },
        ];
        render(<SessionRecap {...props({ log })} />);
        const line = screen.getByTestId('recap-confident-misses').textContent;
        expect(line).toContain('confidence.recap_rechecked[count=2]');
        expect(line).toContain('confidence.recap_right[count=2;total=2]');
        // The re-checks are not extra reviews.
        expect(screen.getByTestId('recap-reviewed').textContent).toBe('3');
    });

    it('says how many were re-checked when the session ended early', () => {
        const log: RatingLogEntry[] = [
            { ...entry('a', 'd1', 'again'), confidence: 1 },
            { ...entry('b', 'd1', 'again'), confidence: 1 },
            { ...entry('a', 'd1', 'again', true), recheck: true },
        ];
        render(<SessionRecap {...props({ log })} />);
        const line = screen.getByTestId('recap-confident-misses').textContent;
        expect(line).toContain('confidence.recap_partial[count=2;done=1]');
        expect(line).toContain('confidence.recap_right[count=0;total=1]');
    });

    it('stays out of the way with no confident misses', () => {
        render(<SessionRecap {...props()} />);
        expect(screen.queryByTestId('recap-confident-misses')).toBeNull();
    });
});
