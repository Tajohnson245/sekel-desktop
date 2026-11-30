/**
 * SEKEL-170: fit FSRS-6 parameters to the user's review history with fsrs-rs
 * (@open-spaced-repetition/binding, a napi-rs N-API addon: ABI-stable across
 * Node and Electron, prebuilt for win32-x64, darwin-arm64/x64, linux-x64 —
 * no electron-rebuild). Runs inside the optimizer utility process
 * (optimizerProcess.ts) so a long fit never blocks the main process; it is a
 * plain async function so tests can call it under Node.
 *
 * Fit → evaluate → adopt:
 *  1. fit on everything before the holdout cutoff (the newest 20% of
 *     long-term reviews);
 *  2. score defaults and the fit on the holdout with ts-fsrs's model;
 *  3. only when the fit is better, refit on the full history and return that.
 */
import { computeParameters, FSRSBindingItem, FSRSBindingReview } from '@open-spaced-repetition/binding';
import {
    defaultWeights,
    eligibility,
    evaluateParameters,
    historiesBefore,
    holdoutCutoff,
    normalizeWeights,
    shouldAdopt,
    type CardHistory,
    type Eligibility,
    type FitMetrics,
    type TrainingSet,
} from '../../lib/fsrsPersonalization';

/** fsrs-rs trains on at most this many reviews per card sequence. */
const MAX_SEQ = 1024;

export type OptimizePhase = 'preparing' | 'fitting' | 'evaluating' | 'refitting' | 'done';

export interface OptimizeProgress {
    phase: OptimizePhase;
    /** 0–1 over the whole job. */
    fraction: number;
}

export type OptimizeOutcome =
    | { status: 'insufficient'; eligibility: Eligibility }
    | {
        status: 'adopted' | 'not_better';
        eligibility: Eligibility;
        /** The fitted weights (full history) when adopted. */
        w: number[] | null;
        defaults: FitMetrics;
        fitted: FitMetrics;
        durationMs: number;
    };

/** One training item per long-term review: the card's history up to and including it. */
export function toBindingItems(histories: readonly CardHistory[]): FSRSBindingItem[] {
    const items: FSRSBindingItem[] = [];
    for (const h of histories) {
        const reviews = h.reviews.length > MAX_SEQ ? h.reviews.slice(0, MAX_SEQ) : h.reviews;
        const all = reviews.map((r, i) => new FSRSBindingReview(r.rating, i === 0 ? 0 : r.deltaT));
        for (let i = 1; i < all.length; i++) {
            if (reviews[i].deltaT > 0) items.push(new FSRSBindingItem(all.slice(0, i + 1)));
        }
    }
    return items;
}

async function fit(
    histories: readonly CardHistory[],
    onFraction: (f: number) => void,
): Promise<number[]> {
    const items = toBindingItems(histories);
    const raw = await computeParameters(items, {
        modelVersion: 'FSRS-6',
        enableShortTerm: true,
        numRelearningSteps: 1,
        timeout: 200,
        progress: (current, total) => {
            if (total > 0) onFraction(Math.min(1, current / total));
        },
    });
    const w = normalizeWeights(raw);
    if (!w) throw new Error(`FSRS optimizer returned ${Array.isArray(raw) ? raw.length : typeof raw} parameters, expected 21`);
    return w;
}

export async function optimizeTrainingSet(
    set: TrainingSet,
    onProgress: (p: OptimizeProgress) => void = () => {},
): Promise<OptimizeOutcome> {
    const started = Date.now();
    const elig = eligibility(set);
    if (!elig.eligible) return { status: 'insufficient', eligibility: elig };
    const cutoff = holdoutCutoff(set);
    if (cutoff === null) return { status: 'insufficient', eligibility: { ...elig, eligible: false } };

    onProgress({ phase: 'fitting', fraction: 0.02 });
    const trainW = await fit(historiesBefore(set, cutoff), (f) => onProgress({ phase: 'fitting', fraction: 0.02 + f * 0.43 }));

    onProgress({ phase: 'evaluating', fraction: 0.47 });
    const defaults = evaluateParameters(defaultWeights(), set.histories, { from: cutoff });
    const fitted = evaluateParameters(trainW, set.histories, { from: cutoff });
    if (!shouldAdopt(defaults, fitted)) {
        onProgress({ phase: 'done', fraction: 1 });
        return { status: 'not_better', eligibility: elig, w: null, defaults, fitted, durationMs: Date.now() - started };
    }

    onProgress({ phase: 'refitting', fraction: 0.5 });
    const w = await fit(set.histories, (f) => onProgress({ phase: 'refitting', fraction: 0.5 + f * 0.48 }));
    onProgress({ phase: 'done', fraction: 1 });
    return { status: 'adopted', eligibility: elig, w, defaults, fitted, durationMs: Date.now() - started };
}
