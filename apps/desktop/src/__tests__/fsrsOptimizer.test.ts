import { describe, it, expect } from 'vitest';
import { default_w } from 'ts-fsrs';
import { FSRSBinding } from '@open-spaced-repetition/binding';
import { optimizeTrainingSet, toBindingItems, type OptimizeProgress } from '../main/fsrs/optimizerCore';
import { buildTrainingSet, evaluateParameters, eligibility } from '../lib/fsrsPersonalization';
import { simulateReviewRows } from './helpers/fsrsSim';

// SEKEL-170: the real fsrs-rs optimizer (native N-API addon) under Node,
// fitted to a simulated learner whose memory follows known parameters.

describe('FSRS optimizer (fsrs-rs binding)', () => {
    const set = buildTrainingSet(simulateReviewRows({ cards: 200, reviewsPerCard: 10, seed: 21 }));

    it('builds one training item per long-term review', () => {
        expect(toBindingItems(set.histories).length).toBe(set.targetCount);
    });

    it('our ts-fsrs log loss agrees with fsrs-rs on the same data and parameters', () => {
        const ours = evaluateParameters([...default_w], set.histories);
        const theirs = new FSRSBinding([...default_w]).evaluate(toBindingItems(set.histories));
        expect(Math.abs(ours.logLoss - theirs.logLoss)).toBeLessThan(0.01);
    });

    it('fits parameters that beat the defaults on held-out reviews, and reports progress', async () => {
        expect(eligibility(set).eligible).toBe(true);
        const seen: OptimizeProgress[] = [];
        const out = await optimizeTrainingSet(set, (p) => seen.push(p));
        expect(out.status).toBe('adopted');
        if (out.status !== 'adopted') return;
        expect(out.w).toHaveLength(21);
        expect(out.w!.every(Number.isFinite)).toBe(true);
        expect(out.fitted.logLoss).toBeLessThan(out.defaults.logLoss);
        expect(out.fitted.rmseBins).toBeLessThan(out.defaults.rmseBins);
        // Refit on everything also beats the defaults in-sample.
        expect(evaluateParameters(out.w!, set.histories).logLoss).toBeLessThan(evaluateParameters([...default_w], set.histories).logLoss);
        expect(seen.map((p) => p.phase)).toEqual(expect.arrayContaining(['fitting', 'evaluating', 'refitting', 'done']));
        const fractions = seen.map((p) => p.fraction);
        expect(fractions).toEqual([...fractions].sort((a, b) => a - b));
    }, 60_000);

    it('keeps the defaults when the learner already matches them', async () => {
        const match = buildTrainingSet(simulateReviewRows({ cards: 200, reviewsPerCard: 10, seed: 4, w: [...default_w] }));
        const out = await optimizeTrainingSet(match);
        // Either outcome is legitimate here, but a fit is never adopted unless it wins on the holdout.
        if (out.status === 'adopted') expect(out.fitted.logLoss).toBeLessThan(out.defaults.logLoss);
        else expect(out.status).toBe('not_better');
    }, 60_000);

    it('refuses too little history', async () => {
        const small = buildTrainingSet(simulateReviewRows({ cards: 20, reviewsPerCard: 5 }));
        const out = await optimizeTrainingSet(small);
        expect(out.status).toBe('insufficient');
    });
});
