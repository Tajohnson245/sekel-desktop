// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import type { CardWithNote } from '../lib/queries';

// ── Mocks: everything around the engine, so the test exercises StudyPlayer's
//    own queue / rating / undo logic against a controllable `cards` prop. ──────

// A rating and its Undo are each one atomic call (card + review row).
const recordReviewMutate = vi.fn(async () => ({ card: {}, review: { id: `review-${recordReviewMutate.mock.calls.length}` } }));
const undoReviewMutate = vi.fn(async () => ({}));
const completeSessionMutate = vi.fn(async (id: string) => ({ id }));

vi.mock('../hooks/useSessions', () => ({
    useRecordReview: () => ({ mutateAsync: recordReviewMutate, isPending: false }),
    useUndoReview: () => ({ mutateAsync: undoReviewMutate, isPending: false }),
    useCompleteSession: () => ({ mutateAsync: completeSessionMutate }),
}));
vi.mock('../hooks/useExamProfile', () => ({ useExamProfile: () => ({ data: undefined }) }));
vi.mock('../hooks/useYield', () => ({ useYieldScores: () => ({ data: undefined }) }));
vi.mock('../stores/authStore', () => ({
    useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'user-1' } }),
}));
// Mutable per test: profile timer settings and the study UI prefs.
const profile = { show_timer: false, auto_advance_on_timeout: false, max_answer_seconds: 60 };
const uiPrefs = { minimalStudyView: true, spaceGradesGood: true };
vi.mock('../stores/profileStore', () => ({
    useProfileStore: () => ({ profile }),
}));
vi.mock('../stores/uiPrefsStore', () => ({
    useUiPrefsStore: (sel: (s: unknown) => unknown) => sel(uiPrefs),
}));
vi.mock('../components/Card/CardViewer', () => ({
    default: ({ front, isRevealed }: { front: string; isRevealed: boolean }) => (
        <div data-testid="card-front" data-revealed={String(isRevealed)}>{front}</div>
    ),
}));
vi.mock('../components/Study/StudyTimer', () => ({ default: () => null }));
const showToast = vi.fn();
vi.mock('../components/UI', () => ({
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => <button onClick={onClick}>{children}</button>,
    useToast: () => ({ showToast }),
}));
// The recap has its own component test; here it only reports what it was given.
vi.mock('../components/Study/SessionRecap', () => ({
    default: ({ log, sessionId }: { log: { cardId: string; rating: string; practice: boolean }[]; sessionId: string | null }) => (
        <div data-testid="recap" data-session={String(sessionId)}>
            {log.map((e) => `${e.cardId}:${e.rating}:${e.practice ? 'p' : 'r'}`).join(',')}
        </div>
    ),
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown> & { defaultValue?: string }) =>
            (o?.defaultValue ?? k).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(o?.[name] ?? '')),
    }),
}));

import StudyPlayer from '../components/Study/StudyPlayer';
import type { StudyPlayerProps } from '../components/Study/StudyPlayer';

function card(id: string): CardWithNote {
    const past = new Date(Date.now() - 3 * 86_400_000).toISOString();
    return {
        id, user_id: 'user-1', note_id: `n-${id}`, template_index: 0,
        state: 'review', due: past, stability: 5, difficulty: 5,
        elapsed_days: 3, scheduled_days: 3, reps: 3, lapses: 0, last_review: past,
        created_at: past, updated_at: past,
        note: {
            id: `n-${id}`, deck_id: 'deck-1', fields: { Front: id }, format: null,
            note_type: { name: 'Basic', anki_id: null, card_templates: [{ front_template: '{{Front}}', back_template: '{{Front}}' }] },
        },
    } as unknown as CardWithNote;
}

function props(overrides: Partial<StudyPlayerProps> = {}): StudyPlayerProps {
    return {
        source: { kind: 'deck', deckId: 'deck-1', mode: 'due', systemKeys: [] },
        title: 'Deck',
        cards: [card('A'), card('B'), card('C')],
        isLoading: false,
        isFetching: false,
        refetch: vi.fn(async () => undefined),
        createSession: vi.fn(async () => 'session-1'),
        onExit: vi.fn(),
        ...overrides,
    };
}

const front = () => screen.getByTestId('card-front').textContent;
const press = (key: string, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(document, { key, ...init });

async function rateCurrent(key = '3') {
    const before = recordReviewMutate.mock.calls.length;
    press(' ');
    press(key);
    await waitFor(() => expect(recordReviewMutate.mock.calls.length).toBe(before + 1));
}

beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(profile, { show_timer: false, auto_advance_on_timeout: false, max_answer_seconds: 60 });
    Object.assign(uiPrefs, { minimalStudyView: true, spaceGradesGood: true });
});
const revealed = () => screen.getByTestId('card-front').getAttribute('data-revealed') === 'true';
afterEach(() => cleanup());

describe('StudyPlayer queue', () => {
    it('does not skip a card when the query refetches a shorter list after a rating', async () => {
        const p = props();
        const { rerender } = render(<StudyPlayer {...p} />);
        await waitFor(() => expect(front()).toBe('A'));

        await rateCurrent();
        // What the due-cards query returns after A was rated: A is no longer due.
        rerender(<StudyPlayer {...p} cards={[card('B'), card('C')]} />);

        await waitFor(() => expect(front()).toBe('B'));
        await rateCurrent();
        rerender(<StudyPlayer {...p} cards={[card('C')]} />);
        await waitFor(() => expect(front()).toBe('C'));
    });

    it('waits for a background refetch before snapshotting a cached queue', async () => {
        const p = props({ cards: [card('STALE')], isFetching: true });
        const { rerender } = render(<StudyPlayer {...p} />);
        expect(screen.queryByTestId('card-front')).toBeNull();

        rerender(<StudyPlayer {...p} cards={[card('FRESH')]} isFetching={false} />);
        await waitFor(() => expect(front()).toBe('FRESH'));
    });

    it('completes the session after the last card of the frozen queue', async () => {
        const p = props({ cards: [card('A'), card('B')] });
        const { rerender } = render(<StudyPlayer {...p} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent();
        rerender(<StudyPlayer {...p} cards={[card('B')]} />);
        await rateCurrent();
        await waitFor(() => expect(completeSessionMutate).toHaveBeenCalledWith('session-1'));
    });
});

describe('StudyPlayer rating', () => {
    it('records one review per card when the rating key is pressed twice or auto-repeats', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press(' ');
        await act(async () => {
            press('3');
            press('3');
            press('3', { repeat: true });
        });
        await waitFor(() => expect(recordReviewMutate).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(front()).toBe('B'));
    });

    it('retries session creation on the next rating instead of dropping the review', async () => {
        const createSession = vi.fn()
            .mockRejectedValueOnce(new Error('db busy'))
            .mockResolvedValue('session-2');
        render(<StudyPlayer {...props({ createSession })} />);
        await waitFor(() => expect(showToast).toHaveBeenCalledWith('errors.session_create', 'error'));

        await rateCurrent();
        expect(createSession).toHaveBeenCalledTimes(2);
        expect(recordReviewMutate).toHaveBeenCalledWith(expect.objectContaining({
            cardId: 'A',
            review: expect.objectContaining({ session_id: 'session-2', card_id: 'A' }),
        }));
    });
});

describe('StudyPlayer undo', () => {
    it('reverts the card and deletes the review row it wrote', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        const reviewId = (await recordReviewMutate.mock.results[0].value as { review: { id: string } }).review.id;
        await waitFor(() => expect(front()).toBe('B'));

        press('u');
        // One call reverts A's original scheduling and deletes the review row it wrote.
        await waitFor(() => expect(undoReviewMutate).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'A', reviewId, userId: 'user-1' })));
        await waitFor(() => expect(front()).toBe('A'));
    });
});

describe('StudyPlayer grading (SEKEL-159)', () => {
    it('shows the four FSRS grades for every deck, including formerly-SM-2 ones', async () => {
        // A deck that used to be flagged 'sm2' (single "Next" that rated Good):
        // the player no longer asks about the deck's algorithm at all.
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        for (const r of ['again', 'hard', 'good', 'easy']) {
            expect(screen.getByTestId(`rate-${r}`)).toBeTruthy();
        }
        expect(screen.queryByText('common.next')).toBeNull();

        press(' ');
        fireEvent.click(screen.getByTestId('rate-hard'));
        await waitFor(() => expect(recordReviewMutate).toHaveBeenCalledWith(expect.objectContaining({
            cardId: 'A', review: expect.objectContaining({ rating: 'hard' }),
        })));
    });

    it('labels the scheduler chip with the real target and the footer as session accuracy', async () => {
        uiPrefs.minimalStudyView = false;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('fsrs-chip').textContent).toBe('FSRS · 90% target');
        const accuracy = screen.getByTestId('session-accuracy');
        expect(accuracy.textContent).toContain('session accuracy');
        expect(accuracy.getAttribute('title')).toMatch(/not long-term retention/);
        expect(screen.queryByText(/optimal/)).toBeNull();
    });
});

describe('StudyPlayer Space key', () => {
    it('with "Space grades Good" on: first Space reveals, second Space rates Good', async () => {
        uiPrefs.minimalStudyView = false;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('space-hint').textContent).toContain('reveal, then Good');

        press(' ');
        expect(revealed()).toBe(true);
        expect(recordReviewMutate).not.toHaveBeenCalled();

        press(' ');
        await waitFor(() => expect(recordReviewMutate).toHaveBeenCalledTimes(1));
        expect(recordReviewMutate).toHaveBeenCalledWith(expect.objectContaining({
            cardId: 'A', review: expect.objectContaining({ rating: 'good' }),
        }));
        await waitFor(() => expect(front()).toBe('B'));
        expect(revealed()).toBe(false);
    });

    it('a held Space only reveals; auto-repeat never grades', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press(' ');
        press(' ', { repeat: true });
        press(' ', { repeat: true });
        expect(revealed()).toBe(true);
        expect(recordReviewMutate).not.toHaveBeenCalled();
    });

    it('with the preference off: Space toggles the answer and never rates', async () => {
        uiPrefs.minimalStudyView = false;
        uiPrefs.spaceGradesGood = false;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('space-hint').textContent).not.toContain('Good');

        press(' ');
        expect(revealed()).toBe(true);
        press(' ');
        expect(revealed()).toBe(false);
        press(' ');
        expect(revealed()).toBe(true);
        expect(recordReviewMutate).not.toHaveBeenCalled();
        expect(front()).toBe('A');
    });
});

describe('StudyPlayer timer timeout', () => {
    it('auto-flips an unrevealed card, then waits for a grade instead of rating Again', async () => {
        Object.assign(profile, { auto_advance_on_timeout: true, max_answer_seconds: 1 });
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(revealed()).toBe(false);

        // First timeout: the answer is revealed.
        await waitFor(() => expect(revealed()).toBe(true), { timeout: 3000 });
        expect(showToast).toHaveBeenCalledWith('study.timer.auto_flipped', 'success');

        // Second timeout with the answer showing: no rating, a "grade when ready" state.
        await waitFor(() => expect(screen.getByTestId('time-up-hint')).toBeTruthy(), { timeout: 3000 });
        expect(showToast).toHaveBeenCalledWith('study.timer.grade_when_ready', 'success');
        expect(screen.getByTestId('rating-buttons').className).toContain('rating-buttons--time-up');

        // Still waiting a while later: nothing graded, same card, toast shown once.
        await new Promise((r) => setTimeout(r, 1300));
        expect(recordReviewMutate).not.toHaveBeenCalled();
        expect(front()).toBe('A');
        expect(showToast.mock.calls.filter(([k]) => k === 'study.timer.grade_when_ready')).toHaveLength(1);

        // The user's own grade goes through and clears the state for the next card.
        press('4');
        await waitFor(() => expect(recordReviewMutate).toHaveBeenCalledWith(expect.objectContaining({
            cardId: 'A', review: expect.objectContaining({ rating: 'easy' }),
        })));
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('time-up-hint')).toBeNull();
    }, 10_000);
});

describe('StudyPlayer recap + practice (SEKEL-161)', () => {
    it('hands the recap every grade in order, minus an undone one', async () => {
        const p = props({ cards: [card('A'), card('B')] });
        render(<StudyPlayer {...p} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');            // A: again
        await waitFor(() => expect(front()).toBe('B'));
        press('u');                        // undo A
        await waitFor(() => expect(undoReviewMutate).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(front()).toBe('A'));
        press('3');                        // A re-graded good (still revealed after undo)
        await waitFor(() => expect(front()).toBe('B'));
        await rateCurrent('1');            // B: again
        await waitFor(() => expect(screen.getByTestId('recap').textContent).toBe('A:good:r,B:again:r'));
        expect(screen.getByTestId('recap').getAttribute('data-session')).toBe('session-1');
    });

    it('grades practice cards without writing a review or opening a session', async () => {
        const createSession = vi.fn(async () => 'session-x');
        const p = props({ cards: [card('A'), card('B')], practiceCardIds: new Set(['A', 'B']), createSession });
        render(<StudyPlayer {...p} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('practice-chip')).toBeTruthy();
        press(' ');
        press('1');
        await waitFor(() => expect(front()).toBe('B'));
        press(' ');
        press('3');
        await waitFor(() => expect(screen.getByTestId('recap').textContent).toBe('A:again:p,B:good:p'));
        expect(recordReviewMutate).not.toHaveBeenCalled();
        expect(createSession).not.toHaveBeenCalled();
        expect(completeSessionMutate).not.toHaveBeenCalled();
        expect(screen.getByTestId('recap').getAttribute('data-session')).toBe('null');
    });

    it('records the due cards of a mixed misses pass and only practises the rest', async () => {
        const p = props({ cards: [card('A'), card('B')], practiceCardIds: new Set(['B']) });
        render(<StudyPlayer {...p} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.queryByTestId('practice-chip')).toBeNull();
        await rateCurrent('3');
        await waitFor(() => expect(front()).toBe('B'));
        press(' ');
        press('3');
        await waitFor(() => expect(screen.getByTestId('recap').textContent).toBe('A:good:r,B:good:p'));
        expect(recordReviewMutate).toHaveBeenCalledTimes(1);
        // The last card was practice, but the session row the real grade opened is still closed.
        await waitFor(() => expect(completeSessionMutate).toHaveBeenCalledWith('session-1'));
    });
});
