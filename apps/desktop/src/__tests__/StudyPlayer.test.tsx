// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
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
// In-session triage (SEKEL-162): one call per suspend / bury / flag / undo.
const triageMutate = vi.fn(async (_v: { cardIds: string[]; patch: Record<string, unknown> }) => 1);
vi.mock('../hooks/useDecks', () => ({
    useCardTriage: () => ({ mutateAsync: triageMutate, isPending: false }),
}));
// The edit drawer: a stand-in that "saves" new front text for the note.
vi.mock('../components/Card/NoteEditor', () => ({
    default: ({ editingNote, onSaved, onClose }: {
        editingNote: { id: string; fields: Record<string, string> };
        onSaved?: (fields: Record<string, string>) => void;
        onClose: () => void;
    }) => (
        <div data-testid="note-editor" data-note={editingNote.id}>
            <button onClick={() => { onSaved?.({ ...editingNote.fields, Front: `${editingNote.fields.Front} (edited)` }); onClose(); }}>save-edit</button>
            <button onClick={onClose}>cancel-edit</button>
        </div>
    ),
}));
vi.mock('../hooks/useExamProfile', () => ({ useExamProfile: () => ({ data: undefined }) }));
vi.mock('../hooks/useYield', () => ({ useYieldScores: () => ({ data: undefined }) }));
vi.mock('../stores/authStore', () => ({
    useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'user-1' } }),
}));
// Mutable per test: profile timer settings and the study UI prefs.
const profile = { show_timer: false, auto_advance_on_timeout: false, max_answer_seconds: 60 };
const uiPrefs: Record<string, unknown> = { minimalStudyView: true, spaceGradesGood: true, desiredRetention: 0.9, breakIntervalMinutes: 0, askConfidence: false, personalizedFsrs: null, explainAfterMiss: false };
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
    default: ({ log, sessionId, goalProgress }: {
        log: { cardId: string; rating: string; practice: boolean }[];
        sessionId: string | null;
        goalProgress?: { met: boolean } | null;
    }) => (
        <div data-testid="recap" data-session={String(sessionId)} data-goal-met={String(goalProgress?.met ?? 'none')}>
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
    Object.assign(uiPrefs, { minimalStudyView: true, spaceGradesGood: true, desiredRetention: 0.9, breakIntervalMinutes: 0, askConfidence: false, personalizedFsrs: null, explainAfterMiss: false });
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

    it('shows the desired retention from settings on the scheduler chip', async () => {
        uiPrefs.minimalStudyView = false;
        uiPrefs.desiredRetention = 0.95;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('fsrs-chip').textContent).toBe('FSRS · 95% target');
    });

    it('says "personalized" on the chip when scheduling with fitted parameters (SEKEL-170)', async () => {
        uiPrefs.minimalStudyView = false;
        uiPrefs.personalizedFsrs = { version: 1, w: [], created_at: '2026-11-20T00:00:00.000Z' };
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        const chip = screen.getByTestId('fsrs-chip');
        expect(chip.textContent).toBe('FSRS · personalized · 90% target');
        expect(chip.getAttribute('title')).toMatch(/fitted to your own reviews/);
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

// ── In-session triage (SEKEL-162) ───────────────────────────────────────────

/** The last toast's action (the Undo button), if it had one. */
function lastToastAction(): { label: string; onClick: () => void } | undefined {
    const call = showToast.mock.calls.at(-1) as unknown[] | undefined;
    return (call?.[2] as { action?: { label: string; onClick: () => void } } | undefined)?.action;
}

describe('StudyPlayer edit drawer (E)', () => {
    it('opens the note editor for the current card and shows the edit in place, same slot', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('e');
        expect(screen.getByTestId('note-editor').getAttribute('data-note')).toBe('n-A');

        // Study keys are inert while editing: no reveal, no grade.
        press(' ');
        press('3');
        expect(revealed()).toBe(false);
        expect(recordReviewMutate).not.toHaveBeenCalled();

        fireEvent.click(screen.getByText('save-edit'));
        await waitFor(() => expect(screen.queryByTestId('note-editor')).toBeNull());
        expect(front()).toBe('A (edited)');
        expect(recordReviewMutate).not.toHaveBeenCalled();
        expect(triageMutate).not.toHaveBeenCalled();

        // The queue position is unchanged: grading continues with B next.
        await rateCurrent('3');
        await waitFor(() => expect(front()).toBe('B'));
    });
});

describe('StudyPlayer suspend / bury / flag', () => {
    it('S suspends the card, advances, writes no review, and Undo puts it back in its slot', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('s');
        await waitFor(() => expect(triageMutate).toHaveBeenCalledWith({ cardIds: ['A'], patch: { suspended: 1 } }));
        await waitFor(() => expect(front()).toBe('B'));
        expect(recordReviewMutate).not.toHaveBeenCalled();
        expect(screen.getByText(/of 2 due/)).toBeTruthy();

        const undo = lastToastAction();
        expect(undo?.label).toBe('Undo');
        await act(async () => { undo!.onClick(); });
        await waitFor(() => expect(triageMutate).toHaveBeenLastCalledWith({ cardIds: ['A'], patch: { suspended: 0 } }));
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByText(/of 3 due/)).toBeTruthy();
    });

    it('B buries until the next local day start and advances', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('b');
        await waitFor(() => expect(triageMutate).toHaveBeenCalledTimes(1));
        const patch = triageMutate.mock.calls[0][0].patch as { buried_until: string };
        const until = new Date(patch.buried_until);
        expect(until.getTime()).toBeGreaterThan(Date.now());
        expect([until.getHours(), until.getMinutes()]).toEqual([0, 0]);
        await waitFor(() => expect(front()).toBe('B'));
        expect(recordReviewMutate).not.toHaveBeenCalled();
    });

    it('U undoes a bury when it was the last action', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('b');
        await waitFor(() => expect(front()).toBe('B'));
        press('u');
        await waitFor(() => expect(triageMutate).toHaveBeenLastCalledWith({ cardIds: ['A'], patch: { buried_until: null } }));
        await waitFor(() => expect(front()).toBe('A'));
        expect(undoReviewMutate).not.toHaveBeenCalled();
    });

    it('F cycles the flag in place without advancing', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('f');
        await waitFor(() => expect(triageMutate).toHaveBeenCalledWith({ cardIds: ['A'], patch: { flag: 1 } }));
        await waitFor(() => expect(screen.getByTestId('flag-chip').textContent).toContain('study.triage.flags.red'));
        expect(front()).toBe('A');
        press('f');
        await waitFor(() => expect(triageMutate).toHaveBeenLastCalledWith({ cardIds: ['A'], patch: { flag: 2 } }));
        expect(recordReviewMutate).not.toHaveBeenCalled();
    });

    it('the ⋯ menu offers the same actions with their shortcuts', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        fireEvent.click(screen.getByTestId('card-actions-trigger'));
        const menu = screen.getByTestId('card-actions-menu');
        expect(menu.textContent).toContain('Edit card');
        expect(menu.textContent).toContain('Bury until tomorrow');
        expect(menu.textContent).toMatch(/E.*S.*B.*F/);
        fireEvent.click(screen.getByTestId('card-action-suspend'));
        await waitFor(() => expect(triageMutate).toHaveBeenCalledWith({ cardIds: ['A'], patch: { suspended: 1 } }));
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('card-actions-menu')).toBeNull();
    });
});

describe('StudyPlayer leech prompt', () => {
    function lapsingCard(id: string, lapses: number): CardWithNote {
        return { ...card(id), lapses } as CardWithNote;
    }

    it('marks the card a leech on its 6th lapse and offers Edit / Suspend / Keep', async () => {
        render(<StudyPlayer {...props({ cards: [lapsingCard('A', 5), card('B')] })} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        const updates = (recordReviewMutate.mock.calls[0] as unknown as [{ updates: { lapses: number; is_leech?: number } }])[0].updates;
        expect(updates.lapses).toBe(6);
        expect(updates.is_leech).toBe(1);

        await waitFor(() => expect(screen.getByTestId('leech-prompt')).toBeTruthy());
        expect(screen.getByTestId('leech-prompt').textContent).toContain('6 times');
        // The prompt is modal: grading keys don't reach the next card.
        press(' ');
        expect(revealed()).toBe(false);

        press('s');
        await waitFor(() => expect(triageMutate).toHaveBeenCalledWith({ cardIds: ['A'], patch: { suspended: 1 } }));
        expect(screen.queryByTestId('leech-prompt')).toBeNull();
        // A was already graded: B stays the current card.
        expect(front()).toBe('B');
    });

    it('Edit from the prompt opens the drawer for the leech; Keep just closes it', async () => {
        render(<StudyPlayer {...props({ cards: [lapsingCard('A', 5), lapsingCard('B', 5), card('C')] })} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        await waitFor(() => expect(screen.getByTestId('leech-prompt')).toBeTruthy());
        press('e');
        expect(screen.getByTestId('note-editor').getAttribute('data-note')).toBe('n-A');
        fireEvent.click(screen.getByText('cancel-edit'));

        await rateCurrent('1');
        await waitFor(() => expect(screen.getByTestId('leech-prompt')).toBeTruthy());
        press('k');
        expect(screen.queryByTestId('leech-prompt')).toBeNull();
        expect(triageMutate).not.toHaveBeenCalled();
    });

    it('does not prompt for a card that is already a leech', async () => {
        render(<StudyPlayer {...props({ cards: [{ ...lapsingCard('A', 7), is_leech: 1 } as CardWithNote, card('B')] })} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('leech-chip')).toBeTruthy();
        await rateCurrent('1');
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('leech-prompt')).toBeNull();
    });
});

describe('StudyPlayer source link (SEKEL-165)', () => {
    const SOURCE = {
        source_doc_name: 'endocrine.pdf',
        source_ref: JSON.stringify({ chunk: 2, page: 14 }),
        source_excerpt: 'Insulin is secreted by beta cells of the pancreatic islets.',
    };
    const fetchNoteSource = vi.fn(async (noteId: string) => (noteId === 'n-A' ? SOURCE : null));

    function sourcedCard(id: string): CardWithNote {
        const c = card(id);
        return { ...c, note: { ...c.note, fields: { Front: `Which cells secrete insulin (${id})?`, Back: 'Beta cells' } } } as CardWithNote;
    }

    beforeEach(async () => {
        const { clearNoteSourceCache } = await import('../hooks/useNoteSource');
        clearNoteSourceCache();
        fetchNoteSource.mockClear();
        (window as unknown as { electronAPI: unknown }).electronAPI = { db: { fetchNoteSource } };
    });
    afterEach(() => {
        delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    });

    it('offers Source only after the reveal, and O opens the excerpt with the answer terms marked', async () => {
        const p = props({ cards: [sourcedCard('A'), card('B')] });
        render(<StudyPlayer {...p} />);
        await waitFor(() => expect(front()).toContain('(A)'));
        expect(screen.queryByTestId('source-btn')).toBeNull();
        expect(fetchNoteSource).not.toHaveBeenCalled();

        press(' ');
        await waitFor(() => expect(screen.getByTestId('source-btn')).toBeTruthy());
        expect(fetchNoteSource).toHaveBeenCalledWith('n-A');

        press('o');
        const panel = screen.getByTestId('source-panel');
        expect(panel.textContent).toContain('endocrine.pdf');
        expect(panel.textContent).toContain('source.page'); // the page from source_ref
        const marks = [...panel.querySelectorAll('mark')].map((m) => m.textContent);
        expect(marks).toEqual(['beta']); // what the answer adds beyond the question

        // Esc closes the popover first, not the session.
        press('Escape');
        expect(screen.queryByTestId('source-panel')).toBeNull();
        expect(p.onExit).not.toHaveBeenCalled();
        expect(screen.queryByText('Exit session?')).toBeNull();

        fireEvent.click(screen.getByTestId('source-btn'));
        expect(screen.getByTestId('source-panel')).toBeTruthy();
    });

    it('shows no Source button for a card without a source, and O does nothing', async () => {
        render(<StudyPlayer {...props({ cards: [card('B'), card('C')] })} />);
        await waitFor(() => expect(front()).toBe('B'));
        press(' ');
        await waitFor(() => expect(fetchNoteSource).toHaveBeenCalledWith('n-B'));
        press('o');
        expect(screen.queryByTestId('source-btn')).toBeNull();
        expect(screen.queryByTestId('source-panel')).toBeNull();
    });

    it('closes the popover when the card changes', async () => {
        render(<StudyPlayer {...props({ cards: [sourcedCard('A'), card('B')] })} />);
        await waitFor(() => expect(front()).toContain('(A)'));
        press(' ');
        await waitFor(() => expect(screen.getByTestId('source-btn')).toBeTruthy());
        press('o');
        expect(screen.getByTestId('source-panel')).toBeTruthy();
        press('3');
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('source-panel')).toBeNull();
    });

    it('lets the leech prompt consult the source', async () => {
        const leech = { ...sourcedCard('A'), lapses: 5 } as CardWithNote;
        render(<StudyPlayer {...props({ cards: [leech, card('B')] })} />);
        await waitFor(() => expect(front()).toContain('(A)'));
        await rateCurrent('1');
        await waitFor(() => expect(screen.getByTestId('leech-source-btn')).toBeTruthy());
        press('o');
        expect(within(screen.getByTestId('leech-prompt')).getByTestId('source-excerpt').textContent).toBe(SOURCE.source_excerpt);
        press('k');
        expect(screen.queryByTestId('leech-prompt')).toBeNull();
    });
});

// ── Focus-session wrapper (SEKEL-167) ────────────────────────────────────────

function newCard(id: string): CardWithNote {
    return { ...card(id), state: 'new' } as CardWithNote;
}

describe('StudyPlayer footer (SEKEL-167)', () => {
    it('shows only the essential keys; the rest live in the ? sheet', async () => {
        uiPrefs.minimalStudyView = false;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        const hints = screen.getByTestId('study-footer').querySelector('.study-shortcuts')!;
        const keys = [...hints.querySelectorAll('.kbd')].map((k) => k.textContent);
        expect(keys).toEqual(['Space', '1–4', 'U', 'Esc', '?']);
        expect(hints.textContent).not.toMatch(/suspend|edit|source/);
        expect(screen.getByTestId('all-shortcuts-hint').textContent).toContain('all shortcuts');
    });

    it('lifts toasts above the rating buttons and footer while the session is open', async () => {
        uiPrefs.minimalStudyView = false;
        const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            return { top: this.dataset.testid === 'rating-zone' ? 700 : 0 } as DOMRect;
        });
        Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
        const { unmount } = render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(document.documentElement.style.getPropertyValue('--toast-offset-bottom')).toBe('212px');
        unmount();
        expect(document.documentElement.style.getPropertyValue('--toast-offset-bottom')).toBe('');
        rect.mockRestore();
    });
});

describe('StudyPlayer session goal (SEKEL-167)', () => {
    it('offers a goal prefilled from the queue, tracks it in the header and reports it met', async () => {
        const p = props({ offerGoal: true, cards: [card('A'), card('B'), newCard('N')] });
        render(<StudyPlayer {...p} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect((screen.getByTestId('goal-reviews') as HTMLInputElement).value).toBe('2');
        expect((screen.getByTestId('goal-new') as HTMLInputElement).value).toBe('1');

        // Aim lower: one review, the new card.
        fireEvent.change(screen.getByTestId('goal-reviews'), { target: { value: '1' } });
        fireEvent.click(screen.getByTestId('goal-set'));
        expect(screen.queryByTestId('goal-prompt')).toBeNull();
        expect(screen.getByTestId('goal-progress').getAttribute('data-total')).toBe('2');

        await rateCurrent();
        await waitFor(() => expect(screen.getByTestId('goal-progress').getAttribute('data-done')).toBe('1'));
        await rateCurrent(); // B: an extra review does not count toward the new card
        await waitFor(() => expect(front()).toBe('N'));
        expect(screen.getByTestId('goal-progress').getAttribute('data-done')).toBe('1');
        await rateCurrent();
        await waitFor(() => expect(screen.getByTestId('recap').getAttribute('data-goal-met')).toBe('true'));
    });

    it('is optional: studying straight away dismisses the prompt with no goal', async () => {
        render(<StudyPlayer {...props({ offerGoal: true })} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('goal-prompt')).toBeTruthy();
        await rateCurrent();
        expect(screen.queryByTestId('goal-prompt')).toBeNull();
        expect(screen.queryByTestId('goal-progress')).toBeNull();
    });

    it('is not offered for a deck session', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.queryByTestId('goal-prompt')).toBeNull();
    });

    it('once met early, "Finish here" ends the session at the recap', async () => {
        render(<StudyPlayer {...props({ offerGoal: true })} />);
        await waitFor(() => expect(front()).toBe('A'));
        fireEvent.change(screen.getByTestId('goal-reviews'), { target: { value: '1' } });
        fireEvent.click(screen.getByTestId('goal-set'));
        await rateCurrent();
        await waitFor(() => expect(screen.getByTestId('goal-wrap-up')).toBeTruthy());
        fireEvent.click(screen.getByTestId('goal-wrap-up'));
        await waitFor(() => expect(screen.getByTestId('recap').textContent).toBe('A:good:r'));
        expect(screen.getByTestId('recap').getAttribute('data-goal-met')).toBe('true');
        await waitFor(() => expect(completeSessionMutate).toHaveBeenCalledWith('session-1'));
    });
});

describe('StudyPlayer break nudge (SEKEL-167)', () => {
    const MIN = 60_000;
    let offset = 0;
    const realNow = Date.now.bind(Date);
    beforeEach(() => {
        offset = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
        uiPrefs.breakIntervalMinutes = 25;
    });
    afterEach(() => { vi.mocked(Date.now).mockRestore(); });

    /** Studies (keeps interacting) for `ms`, without grading. */
    const studyFor = (ms: number) => {
        for (let t = 0; t < ms; t += 30_000) {
            offset += 30_000;
            fireEvent.wheel(window);
        }
    };

    it('suggests a break between cards once 25 active minutes have passed, never mid-card', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        studyFor(26 * MIN);
        // Still on card A: nothing interrupts it.
        expect(screen.queryByTestId('break-banner')).toBeNull();
        await rateCurrent();
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.getByTestId('break-banner')).toBeTruthy();

        // Keep going: gone, and not back until another interval of study.
        fireEvent.click(screen.getByTestId('break-keep-going'));
        expect(screen.queryByTestId('break-banner')).toBeNull();
        studyFor(2 * MIN);
        await rateCurrent();
        await waitFor(() => expect(front()).toBe('C'));
        expect(screen.queryByTestId('break-banner')).toBeNull();
    });

    it('idle time does not count toward the interval', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        studyFor(5 * MIN);
        offset += 40 * MIN; // away from the keyboard
        await rateCurrent();
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('break-banner')).toBeNull();
    });

    it('a break pauses the card timer, freezes the queue and says what is next', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        studyFor(25 * MIN);
        await rateCurrent();
        await waitFor(() => expect(screen.getByTestId('break-banner')).toBeTruthy());
        offset += 10_000; // 10 s on card B before the break
        fireEvent.click(screen.getByTestId('break-take'));
        expect(screen.getByTestId('break-countdown').textContent).toBe('5:00');
        // Study keys are off during the break.
        press('3');
        expect(recordReviewMutate).toHaveBeenCalledTimes(1);

        offset += 5 * MIN + 1000;
        await waitFor(() => expect(screen.queryByTestId('break-countdown')).toBeNull(), { timeout: 2000 });
        expect(screen.getByTestId('break-next').textContent).toBe('focus.break.next');
        fireEvent.click(screen.getByTestId('break-resume'));
        expect(screen.queryByTestId('break-screen')).toBeNull();
        expect(front()).toBe('B');

        offset += 5_000;
        await rateCurrent();
        // B's time excludes the break: ~15 s, not the 60 s cap.
        const review = (recordReviewMutate.mock.calls[1] as unknown as [{ review: { review_duration_ms: number } }])[0].review;
        expect(review.review_duration_ms).toBeGreaterThanOrEqual(15_000);
        expect(review.review_duration_ms).toBeLessThan(20_000);
    });

    it('stays quiet when switched off', async () => {
        uiPrefs.breakIntervalMinutes = 0;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        studyFor(90 * MIN);
        await rateCurrent();
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('break-banner')).toBeNull();
    });
});

describe('StudyPlayer focus mode (SEKEL-167)', () => {
    const setFocusMode = vi.fn(async () => null);
    beforeEach(async () => {
        setFocusMode.mockClear();
        (window as unknown as { electronAPI: unknown }).electronAPI = { window: { setFocusMode } };
        const { useFocusModeStore } = await import('../stores/focusModeStore');
        useFocusModeStore.setState({ active: false });
    });
    afterEach(() => {
        delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    });

    it('Z enters focus mode (full screen + minimal view); Esc leaves it before leaving the session', async () => {
        uiPrefs.minimalStudyView = false;
        const p = props();
        render(<StudyPlayer {...p} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('study-footer')).toBeTruthy();

        press('z');
        expect(setFocusMode).toHaveBeenLastCalledWith(true);
        await waitFor(() => expect(screen.queryByTestId('study-footer')).toBeNull());
        expect(screen.getByTestId('focus-mode-hint')).toBeTruthy();

        await rateCurrent(); // so Esc would otherwise ask to exit
        press('Escape');
        expect(setFocusMode).toHaveBeenLastCalledWith(false);
        expect(screen.queryByText('Exit session?')).toBeNull();
        expect(p.onExit).not.toHaveBeenCalled();

        press('Escape');
        expect(screen.getByText('Exit session?')).toBeTruthy();
    });

    it('ends with the session', async () => {
        const { unmount } = render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('z');
        unmount();
        expect(setFocusMode).toHaveBeenLastCalledWith(false);
    });
});

describe('StudyPlayer confidence + hypercorrection (SEKEL-168)', () => {
    const six = () => ['A', 'B', 'C', 'D', 'E', 'F'].map(card);
    const lastReview = () => (recordReviewMutate.mock.calls.at(-1) as unknown as [{ cardId: string; review: Record<string, unknown> }])[0];

    it('setting off: no prompt, Q / W do nothing and the review carries no confidence', async () => {
        uiPrefs.minimalStudyView = false;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.queryByTestId('confidence-prompt')).toBeNull();
        expect(screen.queryByTestId('confidence-hint')).toBeNull();
        press('w');
        press('q');
        expect(revealed()).toBe(false);
        await rateCurrent('3');
        expect(lastReview().review).not.toHaveProperty('confidence');
    });

    it('setting on: W = Sure and Q = Unsure each reveal in one keystroke and land on the review', async () => {
        uiPrefs.askConfidence = true;
        uiPrefs.minimalStudyView = false;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('confidence-prompt')).toBeTruthy();
        expect(screen.getByTestId('confidence-hint').textContent).toContain('Q');

        press('w');
        expect(revealed()).toBe(true);
        expect(screen.queryByTestId('confidence-prompt')).toBeNull();
        expect(screen.getByTestId('confidence-chip').textContent).toBe('confidence.you_said_sure');
        press('3');
        await waitFor(() => expect(front()).toBe('B'));
        expect(lastReview().review).toMatchObject({ card_id: 'A', confidence: 1, rating: 'good' });

        press('q');
        expect(revealed()).toBe(true);
        press('4');
        await waitFor(() => expect(front()).toBe('C'));
        expect(lastReview().review).toMatchObject({ card_id: 'B', confidence: 0 });
    });

    it('setting on: Space still reveals with no confidence recorded; the buttons work too', async () => {
        uiPrefs.askConfidence = true;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press(' ');
        expect(revealed()).toBe(true);
        expect(screen.queryByTestId('confidence-chip')).toBeNull();
        press('3');
        await waitFor(() => expect(front()).toBe('B'));
        expect(lastReview().review).not.toHaveProperty('confidence');

        fireEvent.click(screen.getByTestId('confidence-unsure'));
        expect(revealed()).toBe(true);
        press('3');
        await waitFor(() => expect(front()).toBe('C'));
        expect(lastReview().review).toMatchObject({ card_id: 'B', confidence: 0 });
    });

    it('Sure then Again: holds the answer with the "you were sure" note, then re-checks it 3 cards later without a review', async () => {
        uiPrefs.askConfidence = true;
        render(<StudyPlayer {...props({ cards: six() })} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('w');
        press('1');
        await waitFor(() => expect(screen.getByTestId('hypercorrection-note')).toBeTruthy());
        expect(lastReview().review).toMatchObject({ card_id: 'A', rating: 'again', confidence: 1 });
        // Held: the answer stays up, grades are ignored until Continue.
        expect(front()).toBe('A');
        expect(revealed()).toBe(true);
        expect(screen.getByTestId('card-surface').className).toContain('study-card-surface--hypercorrect');
        press('3');
        expect(recordReviewMutate).toHaveBeenCalledTimes(1);

        press(' ');
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('hypercorrection-note')).toBeNull();

        for (const id of ['B', 'C', 'D']) {
            await waitFor(() => expect(front()).toBe(id));
            await rateCurrent('3');
        }
        // The re-check: same card, labelled, no confidence prompt, and grading it writes nothing.
        await waitFor(() => expect(front()).toBe('A'));
        expect(screen.getByTestId('recheck-chip')).toBeTruthy();
        expect(screen.queryByTestId('confidence-prompt')).toBeNull();
        const writes = recordReviewMutate.mock.calls.length;
        press(' ');
        press('3');
        await waitFor(() => expect(front()).toBe('E'));
        expect(recordReviewMutate).toHaveBeenCalledTimes(writes);
    });

    it('Undo during the hold reverts the review, drops the re-check and keeps the confidence for the re-grade', async () => {
        uiPrefs.askConfidence = true;
        render(<StudyPlayer {...props({ cards: ['A', 'B', 'C'].map(card) })} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('w');
        press('1');
        await waitFor(() => expect(screen.getByTestId('hypercorrection-note')).toBeTruthy());

        press('u');
        await waitFor(() => expect(undoReviewMutate).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'A', reviewId: 'review-1' })));
        await waitFor(() => expect(screen.queryByTestId('hypercorrection-note')).toBeNull());
        expect(front()).toBe('A');
        expect(revealed()).toBe(true);
        expect(screen.getByTestId('confidence-chip').textContent).toBe('confidence.you_said_sure');

        press('3');
        await waitFor(() => expect(front()).toBe('B'));
        expect(lastReview().review).toMatchObject({ card_id: 'A', rating: 'good', confidence: 1 });
        await rateCurrent('3');
        await rateCurrent('3');
        // No re-check left behind: the recap follows C.
        await waitFor(() => expect(screen.getByTestId('recap').textContent).toBe('A:good:r,B:good:r,C:good:r'));
    });

    it('a confident miss on the last card still gets its re-check before the recap', async () => {
        uiPrefs.askConfidence = true;
        render(<StudyPlayer {...props({ cards: [card('A')] })} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('w');
        press('1');
        await waitFor(() => expect(screen.getByTestId('hypercorrection-note')).toBeTruthy());
        expect(completeSessionMutate).not.toHaveBeenCalled();
        press('Enter');
        await waitFor(() => expect(screen.getByTestId('recheck-chip')).toBeTruthy());
        press(' ');
        press('3');
        await waitFor(() => expect(screen.getByTestId('recap').textContent).toBe('A:again:r,A:good:p'));
        await waitFor(() => expect(completeSessionMutate).toHaveBeenCalledWith('session-1'));
    });
});

describe('StudyPlayer "Why?" after a miss (SEKEL-171)', () => {
    const SOURCE = {
        source_doc_name: 'endocrine.pdf',
        source_ref: JSON.stringify({ chunk: 2, page: 14 }),
        source_excerpt: 'Insulin is secreted by beta cells of the pancreatic islets.',
    };
    const fetchNoteSource = vi.fn(async (noteId: string) => (noteId === 'n-A' ? SOURCE : null));
    const grounded = { hint: 'Beta builds insulin.', explanation: 'Beta cells in the islets release insulin.', grounded: true, unsupported_reason: null, has_source: true };
    const general = { hint: 'Think capitals.', explanation: 'Paris has been the capital for centuries.', grounded: false, unsupported_reason: null, has_source: false };
    const explainCard = vi.fn(async (p: { noteId: string; regenerate?: boolean }) => ({ ok: true, result: p.noteId === 'n-A' ? grounded : general, cached: false }));

    function sourcedCard(id: string): CardWithNote {
        const c = card(id);
        return { ...c, note: { ...c.note, fields: { Front: `Which cells secrete insulin (${id})?`, Back: 'Beta cells' } } } as CardWithNote;
    }

    beforeEach(async () => {
        uiPrefs.explainAfterMiss = true;
        const { clearNoteSourceCache } = await import('../hooks/useNoteSource');
        clearNoteSourceCache();
        fetchNoteSource.mockClear();
        explainCard.mockClear();
        (window as unknown as { electronAPI: unknown }).electronAPI = { db: { fetchNoteSource }, explainCard, notify: { streak: vi.fn() } };
    });
    afterEach(() => {
        delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    });

    it('is never offered before the reveal or after a pass; Again holds the answer with Why?', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('y');
        expect(screen.queryByTestId('why-btn')).toBeNull();
        expect(screen.queryByTestId('explain-panel')).toBeNull();

        press(' ');
        press('y');                           // revealed but not graded: still nothing
        expect(screen.queryByTestId('explain-panel')).toBeNull();
        press('3');                           // Good advances as before
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('miss-note')).toBeNull();

        press(' ');
        press('1');
        await waitFor(() => expect(screen.getByTestId('miss-note')).toBeTruthy());
        expect(front()).toBe('B');
        expect(revealed()).toBe(true);
        expect(screen.getByTestId('why-btn')).toBeTruthy();
        // Not a hypercorrection: no "you were sure" styling.
        expect(screen.getByTestId('card-surface').className).not.toContain('hypercorrect');
        expect(explainCard).not.toHaveBeenCalled();
    });

    it('never blocks advancing: Space continues without asking, and grades wait', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        await waitFor(() => expect(screen.getByTestId('miss-note')).toBeTruthy());
        press('3');
        expect(recordReviewMutate).toHaveBeenCalledTimes(1);
        press(' ');
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('miss-note')).toBeNull();
        expect(explainCard).not.toHaveBeenCalled();
    });

    it('Hard still advances straight away', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('2');
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('miss-note')).toBeNull();
    });

    it('steps through hint, explanation, source on Y, then closes with the next card', async () => {
        render(<StudyPlayer {...props({ cards: [sourcedCard('A'), card('B')] })} />);
        await waitFor(() => expect(front()).toContain('(A)'));
        press(' ');
        await waitFor(() => expect(fetchNoteSource).toHaveBeenCalledWith('n-A'));
        press('1');
        await waitFor(() => expect(screen.getByTestId('miss-note')).toBeTruthy());

        press('y');
        await waitFor(() => expect(screen.getByTestId('explain-hint').textContent).toBe(grounded.hint));
        expect(explainCard).toHaveBeenCalledTimes(1);
        expect(explainCard.mock.calls[0][0]).toMatchObject({ noteId: 'n-A', question: 'Which cells secrete insulin (A)?' });
        expect(screen.getByTestId('explain-label').getAttribute('data-provenance')).toBe('grounded');
        expect(screen.queryByTestId('explain-explanation')).toBeNull();
        expect(screen.queryByTestId('source-panel')).toBeNull();

        press('y');
        expect(screen.getByTestId('explain-explanation').textContent).toBe(grounded.explanation);
        expect(screen.queryByTestId('source-panel')).toBeNull();

        press('y');
        const step = screen.getByTestId('explain-step-source');
        expect(within(step).getByTestId('source-excerpt').textContent).toBe(SOURCE.source_excerpt);
        expect(explainCard).toHaveBeenCalledTimes(1); // one AI call for both text steps

        press(' ');
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('explain-panel')).toBeNull();
        // Nothing is asked about the next card: it hasn't been attempted yet.
        expect(explainCard).toHaveBeenCalledTimes(1);
    });

    it('labels an explanation without a source as general, with no source step', async () => {
        render(<StudyPlayer {...props({ cards: [card('B'), card('C')] })} />);
        await waitFor(() => expect(front()).toBe('B'));
        await rateCurrent('1');
        fireEvent.click(await screen.findByTestId('why-btn'));
        await waitFor(() => expect(screen.getByTestId('explain-label').getAttribute('data-provenance')).toBe('general'));
        press('y');
        expect(screen.getByTestId('explain-explanation')).toBeTruthy();
        press('y');
        expect(screen.queryByTestId('explain-step-source')).toBeNull();
    });

    it('shows a readable error offline, and advancing still works', async () => {
        explainCard.mockImplementationOnce(async () => ({ ok: false, code: 'offline' }) as never);
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        press('y');
        const err = await screen.findByTestId('explain-error');
        expect(err.getAttribute('data-code')).toBe('offline');
        expect(err.textContent).toContain('explain.error_offline');
        fireEvent.click(screen.getByTestId('explain-retry'));
        await waitFor(() => expect(screen.getByTestId('explain-hint')).toBeTruthy());
        expect(explainCard).toHaveBeenCalledTimes(2);

        press(' ');
        await waitFor(() => expect(front()).toBe('B'));
    });

    it('Regenerate asks again past the cache; Esc closes the panel before the session', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        press('y');
        await screen.findByTestId('explain-hint');
        fireEvent.click(screen.getByTestId('explain-regenerate'));
        await waitFor(() => expect(explainCard).toHaveBeenCalledTimes(2));
        expect(explainCard.mock.calls[1][0]).toMatchObject({ regenerate: true });
        press('Escape');
        expect(screen.queryByTestId('explain-panel')).toBeNull();
        expect(screen.queryByText('Exit session?')).toBeNull();
        expect(screen.getByTestId('miss-note')).toBeTruthy();
    });

    it('Undo during the hold closes the panel and lets the card be re-graded', async () => {
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        press('y');
        await screen.findByTestId('explain-panel');
        press('u');
        await waitFor(() => expect(screen.queryByTestId('miss-note')).toBeNull());
        expect(screen.queryByTestId('explain-panel')).toBeNull();
        expect(front()).toBe('A');
        press('3');
        await waitFor(() => expect(front()).toBe('B'));
    });

    it('a miss on the last card shows the recap after Continue', async () => {
        render(<StudyPlayer {...props({ cards: [card('A')] })} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        await screen.findByTestId('miss-note');
        expect(screen.queryByTestId('recap')).toBeNull();
        press(' ');
        await waitFor(() => expect(screen.getByTestId('recap').textContent).toBe('A:again:r'));
    });

    it('a Sure-then-Again card offers Why? inside the hypercorrection note', async () => {
        uiPrefs.askConfidence = true;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        press('w');
        press('1');
        const note = await screen.findByTestId('hypercorrection-note');
        expect(within(note).getByTestId('why-btn')).toBeTruthy();
        expect(screen.queryByTestId('miss-note')).toBeNull();
    });

    it('turned off in Settings: Again advances as before', async () => {
        uiPrefs.explainAfterMiss = false;
        render(<StudyPlayer {...props()} />);
        await waitFor(() => expect(front()).toBe('A'));
        await rateCurrent('1');
        await waitFor(() => expect(front()).toBe('B'));
        expect(screen.queryByTestId('miss-note')).toBeNull();
    });
});
