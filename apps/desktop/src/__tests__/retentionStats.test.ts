import { describe, it, expect } from 'vitest';
import {
    computeTrueRetention,
    computeRetentionByMaturity,
    firstReviewsPerCardDay,
    retentionStatus,
    summarizeTrueRetention,
    type RetentionReviewRow,
} from '../lib/retentionStats';

// SEKEL-163: true retention the Anki way.

/** Local-time ISO for y-m-d h:m. */
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

const row = (card: string, time: string, rating: string, state = 'review', interval_days = 10): RetentionReviewRow =>
    ({ card_id: card, review_time: time, rating, state_before: state, interval_days });

describe('computeTrueRetention', () => {
    it('is null with no reviews', () => {
        expect(computeTrueRetention([])).toEqual({ passed: 0, total: 0, rate: null });
    });

    it('excludes learning and relearning reviews', () => {
        const r = computeTrueRetention([
            row('a', at(2026, 3, 1), 'good'),
            row('b', at(2026, 3, 1), 'again', 'learning'),
            row('c', at(2026, 3, 1), 'again', 'relearning'),
            row('d', at(2026, 3, 1), 'again', 'new'),
        ]);
        expect(r).toEqual({ passed: 1, total: 1, rate: 100 });
    });

    it('counts multiple reviews of a card on the same day once — the first one', () => {
        // Failed, then re-shown as review later the same day and passed: one fail.
        const r = computeTrueRetention([
            row('a', at(2026, 3, 1, 18), 'good'),
            row('a', at(2026, 3, 1, 9), 'again'),
            row('a', at(2026, 3, 2, 9), 'good'), // a new day counts again
        ]);
        expect(r).toEqual({ passed: 1, total: 2, rate: 50 });
    });

    it('treats hard as a pass', () => {
        expect(computeTrueRetention([row('a', at(2026, 3, 1), 'hard')]).rate).toBe(100);
    });

    it('splits days on the local calendar day', () => {
        const firsts = firstReviewsPerCardDay([
            row('a', at(2026, 3, 1, 23, 50), 'again'),
            row('a', at(2026, 3, 2, 0, 10), 'good'),
        ]);
        expect(firsts).toHaveLength(2);
    });
});

describe('computeRetentionByMaturity', () => {
    it('splits on the interval going into the review', () => {
        const r = computeRetentionByMaturity([
            row('young', at(2026, 3, 1), 'good', 'review', 5),
            row('mature', at(2026, 3, 1), 'again', 'review', 40),
            row('mature2', at(2026, 3, 1), 'good', 'review', 30),
        ]);
        expect(r).toEqual({ youngRetention: 100, matureRetention: 50, overallRetention: 67 });
    });
});

describe('summarizeTrueRetention', () => {
    it('reports the last 30 days and every month of the window, empty ones as null', () => {
        const now = new Date(2026, 5, 15, 12); // 15 Jun 2026
        const s = summarizeTrueRetention([
            row('a', at(2026, 6, 10), 'good'),
            row('b', at(2026, 6, 10), 'again'),
            row('c', at(2026, 5, 20), 'good'), // inside 30 days, previous month
            row('d', at(2026, 4, 2), 'good'),  // outside 30 days
        ], now, 3);
        expect(s.last30).toEqual({ passed: 2, total: 3, rate: 67 });
        expect(s.monthly.map((m) => m.month)).toEqual(['2026-04', '2026-05', '2026-06']);
        expect(s.monthly.map((m) => m.rate)).toEqual([100, 100, 50]);
        const empty = summarizeTrueRetention([], now, 2);
        expect(empty.monthly.every((m) => m.rate === null)).toBe(true);
    });
});

describe('retentionStatus', () => {
    const tally = (rate: number, total = 100) => ({ passed: rate, total, rate });
    it('says below / on target / above with a ±2 point band', () => {
        expect(retentionStatus(tally(86), 0.9)).toBe('below');
        expect(retentionStatus(tally(88), 0.9)).toBe('on_target');
        expect(retentionStatus(tally(92), 0.9)).toBe('on_target');
        expect(retentionStatus(tally(95), 0.9)).toBe('above');
    });
    it('does not judge on too few reviews', () => {
        expect(retentionStatus(tally(50, 5), 0.9)).toBe('not_enough_data');
        expect(retentionStatus({ passed: 0, total: 0, rate: null }, 0.9)).toBe('not_enough_data');
    });
});
