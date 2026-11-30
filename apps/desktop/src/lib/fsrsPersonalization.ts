/**
 * Personalized FSRS parameters (SEKEL-170) — the pure side, shared by the
 * main process (training set, evaluation) and the renderer (saved-params
 * parsing, adoption and re-optimize rules).
 *
 * FSRS-6 predicts recall with 21 parameters. ts-fsrs ships the defaults
 * fitted on many collections; fitting them to the user's own review log
 * lowers the prediction error for most people (open-spaced-repetition
 * srs-benchmark). The fitting itself runs in a utility process with
 * fsrs-rs (main/fsrs); this module turns review rows into per-card
 * histories, scores any parameter set on them with ts-fsrs's own model,
 * and decides whether a fitted set is worth adopting.
 */
import { FSRSAlgorithm, dateDiffInDays, default_w, generatorParameters } from 'ts-fsrs';

/** FSRS-6 has 21 parameters. */
export const FSRS6_PARAM_COUNT = 21;
/** Personalization needs this much history (fsrs-rs fits from a few hundred reviews). */
export const MIN_TRAINING_REVIEWS = 400;
export const MIN_TRAINING_CARDS = 50;
/** Long-term reviews (a day or more after the previous one) the fit needs to say anything. */
export const MIN_TARGET_REVIEWS = 200;
/** The newest share of long-term reviews held out to compare default vs fitted. */
export const HOLDOUT_FRACTION = 0.2;
export const MIN_HOLDOUT_REVIEWS = 40;
/** Re-optimize in the background when the last fit is this old… */
export const REOPTIMIZE_AFTER_DAYS = 30;
/** …and the history has grown by at least this share since. */
export const REOPTIMIZE_GROWTH = 0.25;
export const PERSONALIZED_VERSION = 1;

const DAY_MS = 86_400_000;

// ── Training set ──────────────────────────────────────────────────────────────

/** A review row as stored in the local `reviews` table. */
export interface TrainingReviewRow {
    card_id: string;
    rating: string;
    review_time: string;
    state_before: string;
    /** Anki revlog type for imported history: 0 learn, 1 review, 2 relearn, 3 filtered, 4 manual, 5 rescheduled. Null for Sekel reviews. */
    review_type: number | null;
}

export interface HistoryReview {
    /** 1 Again · 2 Hard · 3 Good · 4 Easy */
    rating: number;
    /** Whole days since the previous review (0 for the first and for same-day reviews). */
    deltaT: number;
    /** Review time, ms since epoch. */
    time: number;
}

export interface CardHistory {
    cardId: string;
    reviews: HistoryReview[];
}

export interface TrainingSet {
    histories: CardHistory[];
    /** Reviews kept (all of them, same-day ones included). */
    reviewCount: number;
    cardCount: number;
    /** Reviews a day or more after the previous one: what the model predicts. */
    targetCount: number;
}

const RATING_TO_GRADE: Record<string, number> = { again: 1, hard: 2, good: 3, easy: 4 };

/** Manual and rescheduled entries (Anki revlog types 4/5) aren't recall events. */
function isSchedulingEntry(row: TrainingReviewRow): boolean {
    return row.review_type === null || row.review_type === undefined || (row.review_type >= 0 && row.review_type <= 3);
}

/**
 * Per-card review histories in the shape fsrs-rs trains on.
 *
 * - Manual / rescheduled entries are dropped; practice grades never write a
 *   review row, so there's nothing to drop for them.
 * - A history starts at the card's last review from the New state (Anki's
 *   "remove reviews before the last first learn"): after a reset the earlier
 *   reviews describe a different memory. Cards with no review from New (e.g.
 *   imported mid-life) are skipped — their first known state is unknown.
 * - Elapsed time is whole calendar days the way ts-fsrs measures it when it
 *   schedules (`dateDiffInDays`), so the fit sees what the scheduler feeds it.
 *   Same-day reviews stay in with deltaT 0 (FSRS-6 short-term stability).
 */
export function buildTrainingSet(rows: readonly TrainingReviewRow[]): TrainingSet {
    const byCard = new Map<string, { rating: number; time: number; fromNew: boolean }[]>();
    for (const row of rows) {
        if (!isSchedulingEntry(row)) continue;
        const rating = RATING_TO_GRADE[row.rating];
        const time = Date.parse(row.review_time);
        if (!rating || !Number.isFinite(time)) continue;
        let list = byCard.get(row.card_id);
        if (!list) byCard.set(row.card_id, (list = []));
        list.push({ rating, time, fromNew: row.state_before === 'new' });
    }

    const histories: CardHistory[] = [];
    let reviewCount = 0;
    let targetCount = 0;
    for (const [cardId, list] of byCard) {
        list.sort((a, b) => a.time - b.time);
        let start = -1;
        for (let i = list.length - 1; i >= 0; i--) {
            if (list[i].fromNew) { start = i; break; }
        }
        if (start < 0) continue;
        const kept = list.slice(start);
        const reviews: HistoryReview[] = kept.map((r, i) => ({
            rating: r.rating,
            time: r.time,
            deltaT: i === 0 ? 0 : Math.max(0, dateDiffInDays(new Date(kept[i - 1].time), new Date(r.time))),
        }));
        histories.push({ cardId, reviews });
        reviewCount += reviews.length;
        targetCount += reviews.reduce((n, r, i) => n + (i > 0 && r.deltaT > 0 ? 1 : 0), 0);
    }
    histories.sort((a, b) => (a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0));
    return { histories, reviewCount, cardCount: histories.length, targetCount };
}

export interface Eligibility {
    eligible: boolean;
    reviewCount: number;
    cardCount: number;
    targetCount: number;
    /** Reviews still needed before Optimize unlocks (0 when eligible on count). */
    reviewsNeeded: number;
    /** Cards still needed. */
    cardsNeeded: number;
}

export function eligibility(set: Pick<TrainingSet, 'reviewCount' | 'cardCount' | 'targetCount'>): Eligibility {
    const reviewsNeeded = Math.max(0, MIN_TRAINING_REVIEWS - set.reviewCount);
    const cardsNeeded = Math.max(0, MIN_TRAINING_CARDS - set.cardCount);
    // Enough reviews but nearly all on the same day as the previous one still
    // leaves nothing to predict: ask for more (spaced) reviews.
    const targetsShort = set.targetCount < MIN_TARGET_REVIEWS;
    return {
        eligible: reviewsNeeded === 0 && cardsNeeded === 0 && !targetsShort,
        reviewCount: set.reviewCount,
        cardCount: set.cardCount,
        targetCount: set.targetCount,
        reviewsNeeded: reviewsNeeded > 0 ? reviewsNeeded : targetsShort ? MIN_TARGET_REVIEWS - set.targetCount : 0,
        cardsNeeded,
    };
}

/**
 * Time cutoff for the holdout: the newest HOLDOUT_FRACTION of long-term
 * reviews. Fit on what came before, score on what came after — the honest
 * question is "would these parameters have predicted my later reviews?".
 * Null when the holdout would be too small to trust.
 */
export function holdoutCutoff(set: TrainingSet): number | null {
    const times: number[] = [];
    for (const h of set.histories) {
        h.reviews.forEach((r, i) => { if (i > 0 && r.deltaT > 0) times.push(r.time); });
    }
    const n = Math.floor(times.length * HOLDOUT_FRACTION);
    if (n < MIN_HOLDOUT_REVIEWS) return null;
    times.sort((a, b) => a - b);
    return times[times.length - n];
}

/** Histories truncated to reviews strictly before `cutoff` (the training split). */
export function historiesBefore(set: TrainingSet, cutoff: number): CardHistory[] {
    const out: CardHistory[] = [];
    for (const h of set.histories) {
        const reviews = h.reviews.filter((r) => r.time < cutoff);
        if (reviews.length > 0) out.push({ cardId: h.cardId, reviews });
    }
    return out;
}

// ── Evaluation ────────────────────────────────────────────────────────────────

export interface FitMetrics {
    /** Mean binary cross-entropy of predicted recall vs pass/fail (lower is better). */
    logLoss: number;
    /** RMSE between predicted and actual recall rate over bins (lower is better). */
    rmseBins: number;
    /** Reviews scored. */
    count: number;
}

const EPS = 1e-6;

/** Benchmark-style bin of a count: 0, 1, 2–3, 4–7, … */
function bin(x: number): number {
    return x <= 0 ? 0 : Math.floor(Math.log2(x)) + 1;
}

/**
 * Scores a parameter set on review histories with ts-fsrs's own FSRS-6
 * model — the same one that schedules — replaying each card's memory state
 * and predicting recall at every long-term review. Only reviews at or after
 * `from` (ms) are scored, but every earlier review still feeds the state.
 *
 * RMSE (bins) follows srs-benchmark: reviews grouped by (elapsed days,
 * review number, lapses so far), each bin's mean prediction against its
 * actual pass rate, weighted by bin size.
 */
export function evaluateParameters(
    w: readonly number[],
    histories: readonly CardHistory[],
    opts: { from?: number } = {},
): FitMetrics {
    const algo = new FSRSAlgorithm(generatorParameters({ w: [...w], enable_short_term: true }));
    const from = opts.from ?? -Infinity;
    let lossSum = 0;
    let count = 0;
    const bins = new Map<string, { n: number; p: number; y: number }>();
    for (const h of histories) {
        let state: { stability: number; difficulty: number } | null = null;
        let lapses = 0;
        h.reviews.forEach((r, i) => {
            if (state && i > 0 && r.deltaT > 0 && r.time >= from) {
                const p = Math.min(1 - EPS, Math.max(EPS, algo.forgetting_curve(r.deltaT, state.stability)));
                const y = r.rating > 1 ? 1 : 0;
                lossSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
                count++;
                const key = `${bin(r.deltaT)}|${bin(i)}|${bin(lapses)}`;
                const b = bins.get(key) ?? { n: 0, p: 0, y: 0 };
                b.n++; b.p += p; b.y += y;
                bins.set(key, b);
            }
            if (i > 0 && r.rating === 1 && r.deltaT > 0) lapses++;
            state = algo.next_state(state, r.deltaT, r.rating);
        });
    }
    if (count === 0) return { logLoss: NaN, rmseBins: NaN, count: 0 };
    let sq = 0;
    for (const b of bins.values()) sq += b.n * ((b.p - b.y) / b.n) ** 2;
    return { logLoss: lossSum / count, rmseBins: Math.sqrt(sq / count), count };
}

/**
 * Adopt only a real improvement: lower log loss on the holdout, and the
 * calibration (RMSE bins) not noticeably worse. Defaults win ties.
 */
export function shouldAdopt(defaults: FitMetrics, fitted: FitMetrics): boolean {
    if (!(fitted.count > 0) || !Number.isFinite(fitted.logLoss) || !Number.isFinite(fitted.rmseBins)) return false;
    if (!Number.isFinite(defaults.logLoss)) return false;
    return fitted.logLoss < defaults.logLoss - 1e-4 && fitted.rmseBins <= defaults.rmseBins * 1.05;
}

/**
 * "Predicts your recall N% better": how much smaller the gap between
 * predicted and actual recall (RMSE bins) is with the fitted parameters.
 */
export function improvementPct(defaults: Pick<FitMetrics, 'rmseBins'>, fitted: Pick<FitMetrics, 'rmseBins'>): number {
    if (!(defaults.rmseBins > 0) || !Number.isFinite(fitted.rmseBins)) return 0;
    return Math.max(0, Math.round((1 - fitted.rmseBins / defaults.rmseBins) * 100));
}

// ── Saved parameters (user_profiles.ui_state.fsrs_params) ─────────────────────

export interface SavedMetrics {
    log_loss: number;
    rmse_bins: number;
}

export interface PersonalizedFsrs {
    version: number;
    /** The 21 FSRS-6 weights. */
    w: number[];
    /** When these parameters were fitted (ISO). */
    created_at: string;
    /** Reviews / cards in the history they were fitted on. */
    review_count: number;
    card_count: number;
    /** Holdout scores, defaults vs these parameters. */
    metrics: { default: SavedMetrics; personalized: SavedMetrics; holdout_reviews: number };
    /** Last background re-optimize check (ISO); lets a not-better result wait a month. */
    checked_at?: string;
}

/** 21 finite numbers, or null. */
export function normalizeWeights(value: unknown): number[] | null {
    if (!Array.isArray(value) || value.length !== FSRS6_PARAM_COUNT) return null;
    const w = value.map(Number);
    return w.every((x) => Number.isFinite(x)) ? w : null;
}

function metric(value: unknown): SavedMetrics | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as Record<string, unknown>;
    const ll = Number(v.log_loss);
    const rm = Number(v.rmse_bins);
    return Number.isFinite(ll) && Number.isFinite(rm) ? { log_loss: ll, rmse_bins: rm } : null;
}

/** Parses the synced value; anything malformed (or from a newer version) reads as "defaults". */
export function parsePersonalized(value: unknown): PersonalizedFsrs | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as Record<string, unknown>;
    if (v.version !== PERSONALIZED_VERSION) return null;
    const w = normalizeWeights(v.w);
    const created = typeof v.created_at === 'string' && Number.isFinite(Date.parse(v.created_at)) ? v.created_at : null;
    const m = v.metrics && typeof v.metrics === 'object' ? (v.metrics as Record<string, unknown>) : null;
    const def = metric(m?.default);
    const per = metric(m?.personalized);
    if (!w || !created || !def || !per) return null;
    return {
        version: PERSONALIZED_VERSION,
        w,
        created_at: created,
        review_count: Math.max(0, Math.floor(Number(v.review_count) || 0)),
        card_count: Math.max(0, Math.floor(Number(v.card_count) || 0)),
        metrics: { default: def, personalized: per, holdout_reviews: Math.max(0, Math.floor(Number(m?.holdout_reviews) || 0)) },
        ...(typeof v.checked_at === 'string' ? { checked_at: v.checked_at } : {}),
    };
}

/**
 * Background re-optimize (monthly, gentle): only for someone already on
 * personalized parameters, a month after the last fit or check, once their
 * history grew by a quarter.
 */
export function shouldAutoReoptimize(saved: PersonalizedFsrs | null, currentReviews: number, now: Date = new Date()): boolean {
    if (!saved) return false;
    const last = Math.max(Date.parse(saved.created_at), saved.checked_at ? Date.parse(saved.checked_at) : 0);
    if (!Number.isFinite(last) || now.getTime() - last < REOPTIMIZE_AFTER_DAYS * DAY_MS) return false;
    return currentReviews >= Math.ceil(saved.review_count * (1 + REOPTIMIZE_GROWTH));
}

/** The defaults, as a plain array. */
export function defaultWeights(): number[] {
    return [...default_w];
}

/** What gets saved from an adopted optimizer result. */
export function toSavedPersonalized(
    result: { w: number[] | null; eligibility: Pick<Eligibility, 'reviewCount' | 'cardCount'>; defaults: FitMetrics; fitted: FitMetrics },
    now: Date = new Date(),
): PersonalizedFsrs | null {
    const w = normalizeWeights(result.w);
    if (!w) return null;
    const round = (x: number) => Math.round(x * 10000) / 10000;
    return {
        version: PERSONALIZED_VERSION,
        w,
        created_at: now.toISOString(),
        review_count: result.eligibility.reviewCount,
        card_count: result.eligibility.cardCount,
        metrics: {
            default: { log_loss: round(result.defaults.logLoss), rmse_bins: round(result.defaults.rmseBins) },
            personalized: { log_loss: round(result.fitted.logLoss), rmse_bins: round(result.fitted.rmseBins) },
            holdout_reviews: result.fitted.count,
        },
    };
}
