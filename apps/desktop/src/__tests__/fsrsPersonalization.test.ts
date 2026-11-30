import { describe, it, expect } from 'vitest';
import { default_w } from 'ts-fsrs';
import {
    buildTrainingSet,
    eligibility,
    evaluateParameters,
    historiesBefore,
    holdoutCutoff,
    improvementPct,
    parsePersonalized,
    shouldAdopt,
    shouldAutoReoptimize,
    MIN_TRAINING_CARDS,
    MIN_TRAINING_REVIEWS,
    type TrainingReviewRow,
    type PersonalizedFsrs,
} from '../lib/fsrsPersonalization';
import { simulateReviewRows, trueWeights } from './helpers/fsrsSim';

// SEKEL-170: the pure side of personalized FSRS parameters.

const row = (card: string, rating: string, iso: string, state = 'review', type: number | null = null): TrainingReviewRow =>
    ({ card_id: card, rating, review_time: iso, state_before: state, review_type: type });

describe('buildTrainingSet', () => {
    it('groups by card in time order with whole-day deltas; same-day reviews get 0', () => {
        const set = buildTrainingSet([
            row('a', 'good', '2026-01-03T12:00:00Z'),
            row('a', 'again', '2026-01-01T12:00:00Z', 'new'),
            row('a', 'good', '2026-01-01T12:10:00Z', 'learning'),
            row('a', 'good', '2026-01-10T09:00:00Z'),
        ]);
        expect(set.cardCount).toBe(1);
        expect(set.histories[0].reviews.map((r) => [r.rating, r.deltaT])).toEqual([[1, 0], [3, 0], [3, 2], [3, 7]]);
        expect(set.reviewCount).toBe(4);
        // Only the two reviews a day or more later are predicted.
        expect(set.targetCount).toBe(2);
    });

    it('drops manual / rescheduled entries and unknown ratings', () => {
        const set = buildTrainingSet([
            row('a', 'good', '2026-01-01T12:00:00Z', 'new', 0),
            row('a', 'good', '2026-01-02T12:00:00Z', 'review', 4),
            row('a', 'good', '2026-01-03T12:00:00Z', 'review', 5),
            row('a', 'manual', '2026-01-04T12:00:00Z'),
            row('a', 'good', '2026-01-06T12:00:00Z', 'review', 1),
        ]);
        expect(set.histories[0].reviews.map((r) => r.deltaT)).toEqual([0, 5]);
    });

    it('starts at the last review from New (a reset) and skips cards never seen new', () => {
        const set = buildTrainingSet([
            row('a', 'good', '2026-01-01T12:00:00Z', 'new'),
            row('a', 'again', '2026-01-05T12:00:00Z'),
            row('a', 'easy', '2026-02-01T12:00:00Z', 'new'),
            row('a', 'good', '2026-02-04T12:00:00Z'),
            row('imported', 'good', '2026-01-01T12:00:00Z', 'review'),
            row('imported', 'good', '2026-01-09T12:00:00Z', 'review'),
        ]);
        expect(set.cardCount).toBe(1);
        expect(set.histories[0].reviews.map((r) => [r.rating, r.deltaT])).toEqual([[4, 0], [3, 3]]);
    });
});

describe('eligibility', () => {
    it('counts what is still missing', () => {
        const e = eligibility({ reviewCount: 95, cardCount: 40, targetCount: 3 });
        expect(e.eligible).toBe(false);
        expect(e.reviewsNeeded).toBe(MIN_TRAINING_REVIEWS - 95);
        expect(e.cardsNeeded).toBe(MIN_TRAINING_CARDS - 40);
    });

    it('enough reviews, but almost none spaced, still waits for spaced reviews', () => {
        const e = eligibility({ reviewCount: 500, cardCount: 80, targetCount: 120 });
        expect(e.eligible).toBe(false);
        expect(e.reviewsNeeded).toBe(80);
    });

    it('unlocks at the thresholds', () => {
        expect(eligibility({ reviewCount: 400, cardCount: 50, targetCount: 300 }).eligible).toBe(true);
    });
});

describe('holdout split', () => {
    it('holds out the newest fifth of long-term reviews and trains on what came before', () => {
        const set = buildTrainingSet(simulateReviewRows({ cards: 60, reviewsPerCard: 8, seed: 3 }));
        const cutoff = holdoutCutoff(set)!;
        expect(cutoff).not.toBeNull();
        const train = historiesBefore(set, cutoff);
        expect(train.every((h) => h.reviews.every((r) => r.time < cutoff))).toBe(true);
        const held = set.histories.flatMap((h) => h.reviews.filter((r, i) => i > 0 && r.deltaT > 0 && r.time >= cutoff));
        expect(held.length).toBeGreaterThanOrEqual(Math.floor(set.targetCount * 0.2));
    });

    it('is null when the holdout would be too small', () => {
        const set = buildTrainingSet(simulateReviewRows({ cards: 10, reviewsPerCard: 5 }));
        expect(holdoutCutoff(set)).toBeNull();
    });
});

describe('evaluateParameters', () => {
    it('scores only long-term reviews, with a sane log loss', () => {
        const set = buildTrainingSet(simulateReviewRows({ cards: 80, reviewsPerCard: 8, seed: 11 }));
        const m = evaluateParameters([...default_w], set.histories);
        expect(m.count).toBe(set.targetCount);
        expect(m.logLoss).toBeGreaterThan(0.1);
        expect(m.logLoss).toBeLessThan(1.5);
        expect(m.rmseBins).toBeGreaterThanOrEqual(0);
        expect(m.rmseBins).toBeLessThan(0.6);
    });

    it('the true parameters fit the simulated learner better than the defaults', () => {
        const set = buildTrainingSet(simulateReviewRows({ cards: 150, reviewsPerCard: 10, seed: 5 }));
        const def = evaluateParameters([...default_w], set.histories);
        const truth = evaluateParameters(trueWeights(), set.histories);
        expect(truth.logLoss).toBeLessThan(def.logLoss);
        expect(truth.rmseBins).toBeLessThan(def.rmseBins);
    });

    it('a perfect-recall history has lower loss when predictions are higher', () => {
        const histories = [{ cardId: 'a', reviews: [
            { rating: 3, deltaT: 0, time: 0 }, { rating: 3, deltaT: 3, time: 3 }, { rating: 3, deltaT: 10, time: 13 },
        ] }];
        const strong = [...default_w]; strong[2] *= 5; // much higher initial stability for Good
        expect(evaluateParameters(strong, histories).logLoss).toBeLessThan(evaluateParameters([...default_w], histories).logLoss);
    });

    it('respects `from`, but still replays earlier reviews', () => {
        const set = buildTrainingSet(simulateReviewRows({ cards: 40, reviewsPerCard: 8 }));
        const cutoff = holdoutCutoff(set) ?? Date.now() - 60 * 86_400_000;
        const m = evaluateParameters([...default_w], set.histories, { from: cutoff });
        expect(m.count).toBeLessThan(set.targetCount);
        expect(m.count).toBeGreaterThan(0);
    });
});

describe('adoption rule', () => {
    const d = { logLoss: 0.40, rmseBins: 0.08, count: 200 };
    it('adopts a lower log loss with RMSE no worse', () => {
        expect(shouldAdopt(d, { logLoss: 0.36, rmseBins: 0.05, count: 200 })).toBe(true);
    });
    it('keeps the defaults on a tie, a worse loss, or worse calibration', () => {
        expect(shouldAdopt(d, { logLoss: 0.40, rmseBins: 0.05, count: 200 })).toBe(false);
        expect(shouldAdopt(d, { logLoss: 0.42, rmseBins: 0.05, count: 200 })).toBe(false);
        expect(shouldAdopt(d, { logLoss: 0.38, rmseBins: 0.10, count: 200 })).toBe(false);
        expect(shouldAdopt(d, { logLoss: NaN, rmseBins: NaN, count: 0 })).toBe(false);
    });
    it('reports the improvement as the shrink in RMSE (bins)', () => {
        expect(improvementPct(d, { rmseBins: 0.06 })).toBe(25);
        expect(improvementPct(d, { rmseBins: 0.09 })).toBe(0);
    });
});

describe('saved parameters', () => {
    const saved: PersonalizedFsrs = {
        version: 1, w: [...default_w], created_at: '2026-10-01T00:00:00.000Z', review_count: 1000, card_count: 120,
        metrics: { default: { log_loss: 0.4, rmse_bins: 0.08 }, personalized: { log_loss: 0.35, rmse_bins: 0.04 }, holdout_reviews: 150 },
    };

    it('round-trips and rejects malformed values', () => {
        expect(parsePersonalized(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
        expect(parsePersonalized(null)).toBeNull();
        expect(parsePersonalized({ ...saved, w: [1, 2, 3] })).toBeNull();
        expect(parsePersonalized({ ...saved, w: [...default_w.slice(0, 20), NaN] })).toBeNull();
        expect(parsePersonalized({ ...saved, version: 2 })).toBeNull();
        expect(parsePersonalized({ ...saved, metrics: undefined })).toBeNull();
    });

    it('re-optimizes after a month once the history grew by a quarter', () => {
        const later = new Date('2026-11-05T00:00:00Z');
        expect(shouldAutoReoptimize(saved, 1250, later)).toBe(true);
        expect(shouldAutoReoptimize(saved, 1249, later)).toBe(false);
        expect(shouldAutoReoptimize(saved, 5000, new Date('2026-10-20T00:00:00Z'))).toBe(false);
        expect(shouldAutoReoptimize({ ...saved, checked_at: '2026-10-25T00:00:00Z' }, 5000, later)).toBe(false);
        expect(shouldAutoReoptimize(null, 5000, later)).toBe(false);
    });
});
