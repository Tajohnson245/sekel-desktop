import { describe, it, expect } from 'vitest';
import { selectPriorityQueue, buildMissesSession, LEARN_AHEAD_MS } from '../lib/studyQueue';
import { getRetrievability } from '../lib/fsrs';
import type { Card, CardState } from '../lib/types';

const NOW = new Date('2026-03-10T12:00:00.000Z');
const DAY = 86_400_000;
const MIN = 60_000;

function card(id: string, state: CardState, opts: { dueOffsetMs?: number; stability?: number; lastReviewDaysAgo?: number } = {}): Card {
    const due = new Date(NOW.getTime() + (opts.dueOffsetMs ?? 0)).toISOString();
    const last = opts.lastReviewDaysAgo != null ? new Date(NOW.getTime() - opts.lastReviewDaysAgo * DAY).toISOString() : null;
    return {
        id, user_id: 'u', anki_id: null, ease_factor: null, note_id: `n-${id}`, template_index: 0,
        state, due, stability: opts.stability ?? 0, difficulty: 5,
        elapsed_days: opts.lastReviewDaysAgo ?? 0, scheduled_days: 0, reps: state === 'new' ? 0 : 3,
        lapses: 0, last_review: state === 'new' ? null : last, learning_steps: 0,
        created_at: NOW.toISOString(), updated_at: NOW.toISOString(),
    } as Card;
}

describe('selectPriorityQueue (Quick 5)', () => {
    it('returns the queue untouched when no limit is set', () => {
        const q = [card('n1', 'new'), card('r1', 'review', { dueOffsetMs: -DAY, stability: 3, lastReviewDaysAgo: 4 })];
        expect(selectPriorityQueue(q, 0, NOW)).toBe(q);
    });

    it('serves due relearning first, then reviews by lowest retrievability, then new, then not-yet-due learning', () => {
        // The full-pass order is learning → new → review; Quick 5 must not spend itself on new cards.
        const q = [
            card('learn-later', 'learning', { dueOffsetMs: 8 * MIN }),
            card('relearn-due', 'relearning', { dueOffsetMs: -2 * MIN, stability: 1, lastReviewDaysAgo: 0 }),
            card('new-1', 'new'),
            card('new-2', 'new'),
            // Barely due, well-remembered (stable memory, short gap) → high R.
            card('review-fresh', 'review', { dueOffsetMs: -1 * MIN, stability: 30, lastReviewDaysAgo: 10 }),
            // Long overdue on a weak memory → lowest R.
            card('review-slipping', 'review', { dueOffsetMs: -20 * DAY, stability: 2, lastReviewDaysAgo: 25 }),
            card('review-mid', 'review', { dueOffsetMs: -3 * DAY, stability: 5, lastReviewDaysAgo: 8 }),
        ];
        const order = selectPriorityQueue(q, 10, NOW).map((c) => c.id);
        expect(order).toEqual([
            'relearn-due',
            'review-slipping', 'review-mid', 'review-fresh',
            'new-1', 'new-2',
            'learn-later',
        ]);
        // Sanity: the retrievability ordering is the real FSRS one.
        const r = (id: string) => getRetrievability(q.find((c) => c.id === id)!, NOW);
        expect(r('review-slipping')).toBeLessThan(r('review-mid'));
        expect(r('review-mid')).toBeLessThan(r('review-fresh'));
    });

    it('picks the most urgent subset when the queue is longer than the limit', () => {
        const reviews = Array.from({ length: 30 }, (_, i) =>
            card(`r${i}`, 'review', { dueOffsetMs: -(i + 1) * DAY, stability: 4, lastReviewDaysAgo: i + 5 }));
        const fresh = Array.from({ length: 10 }, (_, i) => card(`n${i}`, 'new'));
        const picked = selectPriorityQueue([...fresh, ...reviews], 20, NOW);
        expect(picked).toHaveLength(20);
        expect(picked.every((c) => c.state === 'review')).toBe(true);
        // Most overdue (lowest R at equal stability) first: r29, r28, …
        expect(picked[0].id).toBe('r29');
        expect(picked.map((c) => c.id)).not.toContain('r0');
    });

    it('does not mutate its input', () => {
        const q = [card('n1', 'new'), card('r1', 'review', { dueOffsetMs: -DAY, stability: 3, lastReviewDaysAgo: 4 })];
        const copy = [...q];
        selectPriorityQueue(q, 1, NOW);
        expect(q).toEqual(copy);
    });
});

describe('buildMissesSession', () => {
    it('keeps the order the cards were missed in and drops unknown / duplicate ids', () => {
        const cards = [
            card('b', 'relearning', { dueOffsetMs: 10 * MIN }),
            card('a', 'learning', { dueOffsetMs: 1 * MIN }),
        ];
        const s = buildMissesSession(cards, ['a', 'ghost', 'b', 'a'], NOW);
        expect(s.cards.map((c) => c.id)).toEqual(['a', 'b']);
    });

    it('grades cards due within the learn-ahead window for real and practises the rest', () => {
        const cards = [
            card('due-now', 'relearning', { dueOffsetMs: -1 * MIN }),
            card('step-10m', 'relearning', { dueOffsetMs: 10 * MIN }),
            card('edge', 'learning', { dueOffsetMs: LEARN_AHEAD_MS }),
            card('later', 'relearning', { dueOffsetMs: LEARN_AHEAD_MS + MIN }),
            card('graduated', 'review', { dueOffsetMs: 3 * DAY }),
        ];
        const s = buildMissesSession(cards, cards.map((c) => c.id), NOW);
        expect([...s.practiceIds].sort()).toEqual(['graduated', 'later']);
    });

    it('practises a card that is somehow still new (never scheduled)', () => {
        const s = buildMissesSession([card('n', 'new')], ['n'], NOW);
        expect(s.practiceIds.has('n')).toBe(true);
    });
});
