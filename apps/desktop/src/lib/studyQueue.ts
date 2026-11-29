/**
 * Pure queue builders for the short sessions (SEKEL-161): the "Quick 5"
 * priority subset and the end-of-session "review your misses" pass. Kept free
 * of React and IPC so they can be unit-tested directly.
 */
import { getRetrievability } from './fsrs';
import type { Card } from './types';

type QueueCard = Card;
type DueFields = Pick<Card, 'id' | 'state' | 'due'>;

function dueMs(card: Pick<Card, 'due'>): number {
    const ms = Date.parse(card.due ?? '');
    return Number.isFinite(ms) ? ms : 0;
}

function safeRetrievability(card: QueueCard, now: Date): number {
    try {
        const r = getRetrievability(card, now);
        return Number.isFinite(r) ? r : 0;
    } catch {
        return 0;
    }
}

/**
 * The `limit` most urgent cards of a due queue, most urgent first.
 *
 * The full Review-All queue is ordered for a complete pass (learning → new →
 * reviews), so its first N cards are not the N that matter most: a short
 * session would spend itself on new cards while overdue reviews wait. Urgency
 * here is:
 *   1. learning / relearning cards already due (a lapse mid-relearn, or a new
 *      card mid-steps: skipping them now loses the short-term step), by due;
 *   2. due review cards, lowest FSRS retrievability first (the memories most
 *      likely to be slipping; ties → most overdue first);
 *   3. new cards, in the queue's own (yield) order;
 *   4. learning cards not yet due, by due.
 * Returns the whole queue in that order when it is no longer than `limit`;
 * `limit <= 0` means "no limit" and returns the queue untouched.
 */
export function selectPriorityQueue<T extends QueueCard>(cards: T[], limit: number, now: Date = new Date()): T[] {
    if (!(limit > 0)) return cards;
    const nowMs = now.getTime();
    const isLearning = (c: T) => c.state === 'learning' || c.state === 'relearning';

    const learningDue = cards.filter((c) => isLearning(c) && dueMs(c) <= nowMs)
        .sort((a, b) => dueMs(a) - dueMs(b));
    const reviews = cards.filter((c) => c.state === 'review')
        .map((c) => ({ c, r: safeRetrievability(c, now) }))
        .sort((a, b) => (a.r - b.r) || (dueMs(a.c) - dueMs(b.c)))
        .map(({ c }) => c);
    const fresh = cards.filter((c) => c.state === 'new');
    const learningLater = cards.filter((c) => isLearning(c) && dueMs(c) > nowMs)
        .sort((a, b) => dueMs(a) - dueMs(b));

    return [...learningDue, ...reviews, ...fresh, ...learningLater].slice(0, limit);
}

/**
 * How far ahead a (re)learning card may be shown and still be graded for real —
 * Anki's default "learn ahead limit". A card rated Again comes back on a
 * 1–10 minute step, so a misses pass started from the recap normally lands
 * inside this window.
 */
export const LEARN_AHEAD_MS = 20 * 60 * 1000;

export interface MissesSession<T> {
    /** The missed cards, in the order they were missed (unknown ids dropped). */
    cards: T[];
    /**
     * Cards that are not due yet (beyond the learn-ahead window). These are
     * shown as practice: grading them writes no review row and leaves the
     * schedule untouched, so a corrective pass can't pull a card forward.
     */
    practiceIds: Set<string>;
}

/**
 * The delayed corrective pass over this session's Again cards. `cards` is the
 * FRESH state of those cards (after their Again rating), `missedIds` the order
 * they were missed in. A card due within the learn-ahead window goes through
 * the normal review flow — it is due again on its learning step anyway, so the
 * review is exactly the one the scheduler asked for. Anything further out is
 * practice-only.
 */
export function buildMissesSession<T extends DueFields>(
    cards: T[],
    missedIds: string[],
    now: Date = new Date(),
    learnAheadMs: number = LEARN_AHEAD_MS,
): MissesSession<T> {
    const byId = new Map(cards.map((c) => [c.id, c]));
    const seen = new Set<string>();
    const ordered: T[] = [];
    for (const id of missedIds) {
        const c = byId.get(id);
        if (!c || seen.has(id)) continue;
        seen.add(id);
        ordered.push(c);
    }
    const horizon = now.getTime() + learnAheadMs;
    const practiceIds = new Set(
        ordered.filter((c) => c.state === 'new' || dueMs(c) > horizon).map((c) => c.id),
    );
    return { cards: ordered, practiceIds };
}
