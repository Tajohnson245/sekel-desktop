/**
 * SEKEL-170: personalized FSRS parameters — the main-process side.
 *
 * Reads the review log from SQLite, says whether there's enough of it, and
 * runs the fit in a utility process (optimizerProcess.ts). The renderer owns
 * what happens next: it saves an adopted result in user_profiles.ui_state
 * (synced) and pushes the weights to the schedulers.
 */
import path from 'path';
import { utilityProcess } from 'electron';
import { createLogger, consoleTransport } from '@sekel/observability';
import { getDb } from '../db/index';
import { buildTrainingSet, eligibility, type Eligibility, type TrainingReviewRow, type TrainingSet } from '../../lib/fsrsPersonalization';
import type { OptimizeOutcome, OptimizeProgress } from './optimizerCore';

const log = createLogger({ module: 'fsrs-optimizer', transports: [consoleTransport] });

/** A fit that takes longer than this is stopped (it would be a bug). */
const JOB_TIMEOUT_MS = 5 * 60_000;

export function loadTrainingSet(userId: string): TrainingSet {
    const rows = getDb().prepare(`
        SELECT card_id, rating, review_time, state_before, review_type
        FROM reviews
        WHERE user_id = ?
        ORDER BY card_id, review_time
    `).all(userId) as TrainingReviewRow[];
    return buildTrainingSet(rows);
}

/** How much usable history there is, and what's still missing. */
export function getPersonalizationStatus(userId: string): Eligibility {
    return eligibility(loadTrainingSet(userId));
}

type Runner = (set: TrainingSet, onProgress: (p: OptimizeProgress) => void) => Promise<OptimizeOutcome>;

/** Runs the fit in a fresh utility process; it exits when done. */
export const runInUtilityProcess: Runner = (set, onProgress) => new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(__dirname, 'fsrsOptimizer.js'), [], {
        serviceName: 'Sekel FSRS optimizer',
        stdio: 'inherit',
    });
    let settled = false;
    const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
        child.kill();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('FSRS optimizer timed out'))), JOB_TIMEOUT_MS);
    child.on('message', (msg: { type?: string; progress?: OptimizeProgress; outcome?: OptimizeOutcome; message?: string }) => {
        if (msg?.type === 'progress' && msg.progress) onProgress(msg.progress);
        else if (msg?.type === 'result' && msg.outcome) { const outcome = msg.outcome; finish(() => resolve(outcome)); }
        else if (msg?.type === 'error') finish(() => reject(new Error(msg.message || 'FSRS optimizer failed')));
    });
    child.on('exit', (code) => finish(() => reject(new Error(`FSRS optimizer exited (${code})`))));
    child.on('spawn', () => child.postMessage({ type: 'run', set }));
});

let runner: Runner = runInUtilityProcess;
/** Tests swap the runner (no utility processes under Vitest). */
export function setOptimizerRunner(next: Runner | null): void {
    runner = next ?? runInUtilityProcess;
}

let inFlight: { userId: string; promise: Promise<OptimizeOutcome>; listeners: Set<(p: OptimizeProgress) => void> } | null = null;

/**
 * Fits parameters to the user's history. One job at a time: a second call
 * while one runs joins it (and its progress).
 */
export function optimizeForUser(userId: string, onProgress: (p: OptimizeProgress) => void = () => {}): Promise<OptimizeOutcome> {
    if (inFlight && inFlight.userId === userId) {
        inFlight.listeners.add(onProgress);
        return inFlight.promise;
    }
    if (inFlight) return Promise.reject(new Error('Another optimization is running'));
    const listeners = new Set([onProgress]);
    const emit = (p: OptimizeProgress) => listeners.forEach((fn) => { try { fn(p); } catch { /* window gone */ } });
    const promise = (async () => {
        emit({ phase: 'preparing', fraction: 0 });
        const set = loadTrainingSet(userId);
        const elig = eligibility(set);
        if (!elig.eligible) return { status: 'insufficient', eligibility: elig } as OptimizeOutcome;
        const started = Date.now();
        const outcome = await runner(set, emit);
        log.info('FSRS optimization finished', {
            status: outcome.status, reviews: set.reviewCount, cards: set.cardCount, ms: Date.now() - started,
        });
        return outcome;
    })().finally(() => { inFlight = null; });
    inFlight = { userId, promise, listeners };
    return promise;
}
