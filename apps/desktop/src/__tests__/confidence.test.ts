import { describe, it, expect } from 'vitest';
import {
    RECHECK_GAP, MIN_TAGGED_FOR_CALIBRATION,
    calibrationVerdict, insertRecheck, isConfidentMiss, recheckInsertIndex, removeRecheck, summarizeCalibration,
    type CalibrationRow,
} from '../lib/confidence';

// SEKEL-168: pre-reveal confidence, the hypercorrection re-check and calibration.

const q = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (queue: { id: string; recheck?: true }[]) => queue.map((c) => (c.recheck ? `${c.id}*` : c.id));

describe('isConfidentMiss', () => {
    it('is a Sure card graded Again on a real review only', () => {
        expect(isConfidentMiss(1, 'again')).toBe(true);
        expect(isConfidentMiss(1, 'hard')).toBe(false);
        expect(isConfidentMiss(0, 'again')).toBe(false);
        expect(isConfidentMiss(null, 'again')).toBe(false);
        expect(isConfidentMiss(undefined, 'again')).toBe(false);
        expect(isConfidentMiss(1, 'again', true)).toBe(false);
    });
});

describe('recheckInsertIndex', () => {
    it('puts the re-check RECHECK_GAP cards later', () => {
        expect(RECHECK_GAP).toBe(3);
        expect(recheckInsertIndex(0, 10)).toBe(4);
        expect(recheckInsertIndex(2, 10, 5)).toBe(8);
    });

    it('falls back to the end of the queue near the end', () => {
        expect(recheckInsertIndex(8, 10)).toBe(10);
        expect(recheckInsertIndex(9, 10)).toBe(10);
    });

    it('never goes before the next slot', () => {
        expect(recheckInsertIndex(3, 10, 0)).toBe(4);
        expect(recheckInsertIndex(3, 10, -2)).toBe(4);
    });
});

describe('insertRecheck / removeRecheck', () => {
    it('inserts a marked copy three cards after the current one, leaving the input alone', () => {
        const queue = q('A', 'B', 'C', 'D', 'E', 'F');
        const { queue: next, at } = insertRecheck(queue, 0, { id: 'A' });
        expect(at).toBe(4);
        expect(ids(next)).toEqual(['A', 'B', 'C', 'D', 'A*', 'E', 'F']);
        expect(ids(queue)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    });

    it('appends when the queue runs out', () => {
        const { queue: next } = insertRecheck(q('A', 'B'), 1, { id: 'B' });
        expect(ids(next)).toEqual(['A', 'B', 'B*']);
    });

    it('carries the card fields it was given (the post-review state)', () => {
        const { queue: next, at } = insertRecheck([{ id: 'A', state: 'review' }], 0, { id: 'A', state: 'relearning' });
        expect(next[at!]).toEqual({ id: 'A', state: 'relearning', recheck: true });
    });

    it('never queues two re-checks of the same card', () => {
        const first = insertRecheck(q('A', 'B', 'C', 'D', 'E'), 0, { id: 'A' }).queue;
        const second = insertRecheck(first, 0, { id: 'A' });
        expect(second.at).toBeNull();
        expect(ids(second.queue)).toEqual(ids(first));
    });

    it('removes only the pending re-check after the given slot (Undo)', () => {
        const queue = insertRecheck(q('A', 'B', 'C', 'D', 'E'), 0, { id: 'A' }).queue;
        expect(ids(removeRecheck(queue, 0, 'A'))).toEqual(['A', 'B', 'C', 'D', 'E']);
        // Nothing to remove: unchanged copy.
        expect(ids(removeRecheck(queue, 0, 'B'))).toEqual(ids(queue));
        expect(ids(removeRecheck(queue, 5, 'A'))).toEqual(ids(queue));
    });
});

function rows(sureRight: number, sureWrong: number, unsureRight: number, unsureWrong: number, untagged = 0): CalibrationRow[] {
    const out: CalibrationRow[] = [];
    for (let i = 0; i < sureRight; i++) out.push({ confidence: 1, rating: i % 2 ? 'good' : 'easy' });
    for (let i = 0; i < sureWrong; i++) out.push({ confidence: 1, rating: 'again' });
    for (let i = 0; i < unsureRight; i++) out.push({ confidence: 0, rating: 'hard' });
    for (let i = 0; i < unsureWrong; i++) out.push({ confidence: 0, rating: 'again' });
    for (let i = 0; i < untagged; i++) out.push({ confidence: null, rating: 'again' });
    return out;
}

describe('summarizeCalibration', () => {
    it('splits % correct by Sure / Unsure, counts confident misses and ignores untagged rows', () => {
        const s = summarizeCalibration(rows(47, 3, 6, 4, 100), 30);
        expect(s.days).toBe(30);
        expect(s.tagged).toBe(60);
        expect(s.sure).toEqual({ total: 50, correct: 47, rate: 94 });
        expect(s.unsure).toEqual({ total: 10, correct: 6, rate: 60 });
        expect(s.confidentMisses).toBe(3);
        expect(s.verdict).toBe('well_calibrated');
    });

    it('counts Hard as correct (only Again is a miss)', () => {
        const s = summarizeCalibration([{ confidence: 1, rating: 'hard' }], 30);
        expect(s.sure.rate).toBe(100);
    });

    it('reports no data with nothing tagged', () => {
        const s = summarizeCalibration(rows(0, 0, 0, 0, 5), 90);
        expect(s.tagged).toBe(0);
        expect(s.sure.rate).toBeNull();
        expect(s.unsure.rate).toBeNull();
        expect(s.verdict).toBe('not_enough_data');
    });

    it('needs MIN_TAGGED_FOR_CALIBRATION tagged reviews for a verdict', () => {
        expect(MIN_TAGGED_FOR_CALIBRATION).toBe(20);
        expect(summarizeCalibration(rows(15, 0, 4, 0), 30).verdict).toBe('not_enough_data');
        expect(summarizeCalibration(rows(16, 0, 4, 0), 30).verdict).toBe('well_calibrated');
    });

    it('calls out overconfidence', () => {
        expect(summarizeCalibration(rows(14, 6, 5, 5), 30).verdict).toBe('overconfident');          // 70%
        expect(summarizeCalibration(rows(17, 3, 5, 5), 30).verdict).toBe('somewhat_overconfident'); // 85%
    });

    it('calls out underconfidence when Unsure is right about as often as Sure', () => {
        expect(summarizeCalibration(rows(19, 1, 19, 1), 30).verdict).toBe('underconfident');
    });
});

describe('calibrationVerdict', () => {
    it('wants enough Sure answers before judging them', () => {
        const sure = { total: 5, correct: 5, rate: 100 };
        const unsure = { total: 30, correct: 15, rate: 50 };
        expect(calibrationVerdict(35, sure, unsure)).toBe('not_enough_data');
    });
});
