import { describe, it, expect } from 'vitest';
import { simulateWorkload, workloadDeltaPct, type SimCard } from '../lib/workloadSim';

// SEKEL-163: workload preview sanity — higher desired retention, more reviews.

const DAY = 86_400_000;
const now = new Date(2026, 10, 29, 10, 0);

/** A spread of review cards: stabilities 2–60 days, due over the next weeks (some overdue). */
function deck(n: number): SimCard[] {
    const cards: SimCard[] = [];
    for (let i = 0; i < n; i++) {
        const stability = 2 + (i % 30) * 2;
        const elapsed = Math.max(1, Math.round(stability * 0.8));
        const last = now.getTime() - elapsed * DAY;
        cards.push({
            state: 'review',
            due: new Date(last + stability * DAY).toISOString(),
            stability,
            difficulty: 3 + (i % 5),
            elapsed_days: elapsed,
            scheduled_days: stability,
            reps: 4,
            lapses: i % 7 === 0 ? 1 : 0,
            last_review: new Date(last).toISOString(),
            learning_steps: 0,
        });
    }
    return cards;
}

describe('simulateWorkload', () => {
    const input = { cards: deck(300), newAvailable: 200, newPerDay: 10, days: 30, now };

    it('is monotonic: a higher desired retention never means fewer reviews', () => {
        const totals = [0.8, 0.85, 0.9, 0.95].map((r) => simulateWorkload(input, r).totalReviews);
        for (let i = 1; i < totals.length; i++) expect(totals[i]).toBeGreaterThan(totals[i - 1]);
        // And the climb steepens toward the top end (FSRS "optimal retention" curve).
        expect(totals[3] - totals[2]).toBeGreaterThan(totals[1] - totals[0]);
    });

    it('is deterministic for the same input', () => {
        expect(simulateWorkload(input, 0.9)).toEqual(simulateWorkload(input, 0.9));
    });

    it('reports per-day averages over the window', () => {
        const r = simulateWorkload(input, 0.9);
        expect(r.days).toBe(30);
        expect(r.perDay).toBe(Math.round(r.totalReviews / 30));
        expect(r.cardsSimulated).toBe(300);
    });

    it('counts new cards introduced at the daily pace', () => {
        const none = simulateWorkload({ ...input, cards: [], newAvailable: 0 }, 0.9).totalReviews;
        const some = simulateWorkload({ ...input, cards: [], newAvailable: 50 }, 0.9).totalReviews;
        expect(none).toBe(0);
        // Each new card is seen at least once, plus learning steps.
        expect(some).toBeGreaterThanOrEqual(50);
    });

    it('ignores cards due after the window', () => {
        const far = deck(10).map((c) => ({ ...c, due: new Date(now.getTime() + 90 * DAY).toISOString() }));
        expect(simulateWorkload({ cards: far, newAvailable: 0, newPerDay: 0, days: 30, now }, 0.95).totalReviews).toBe(0);
    });
});

describe('workloadDeltaPct', () => {
    it('is the rounded percent change, null without a baseline', () => {
        expect(workloadDeltaPct(138, 100)).toBe(38);
        expect(workloadDeltaPct(80, 100)).toBe(-20);
        expect(workloadDeltaPct(5, 0)).toBeNull();
    });
});
