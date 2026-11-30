/**
 * True retention (SEKEL-163) — computed the way Anki does, so it can be put
 * honestly next to the desired retention FSRS schedules for:
 *
 * - only reviews of cards that were in the review state (learning and
 *   relearning steps are excluded — they test minutes-old memories);
 * - only the FIRST such review of a card on a local calendar day (a card
 *   failed and then re-shown in the same day counts once, as a fail);
 * - a review passes unless it was graded Again.
 *
 * Pure and dependency-free so the main process (SQLite) and tests share it.
 */
import { localDateKey } from './localDate';

export interface RetentionReviewRow {
    card_id: string;
    review_time: string;
    rating: string;
    state_before: string;
    /** The card's interval going into this review (days). Only for the young/mature split. */
    interval_days?: number | null;
}

export interface RetentionTally {
    passed: number;
    total: number;
    /** Whole percent, or null when there were no qualifying reviews. */
    rate: number | null;
}

export interface MonthlyRetention extends RetentionTally {
    /** 'YYYY-MM' (local). */
    month: string;
}

export interface TrueRetentionSummary {
    last30: RetentionTally;
    /** Oldest first. */
    monthly: MonthlyRetention[];
}

const MATURE_DAYS = 21;

function tally(rows: RetentionReviewRow[]): RetentionTally {
    const total = rows.length;
    const passed = rows.filter((r) => r.rating !== 'again').length;
    return { passed, total, rate: total > 0 ? Math.round((passed / total) * 100) : null };
}

/**
 * The reviews that count toward true retention: review-state only, first per
 * card per local day. Order of the input doesn't matter.
 */
export function firstReviewsPerCardDay(rows: RetentionReviewRow[]): RetentionReviewRow[] {
    const firsts = new Map<string, RetentionReviewRow>();
    for (const r of rows) {
        if (r.state_before !== 'review') continue;
        const t = new Date(r.review_time);
        if (Number.isNaN(t.getTime())) continue;
        const key = `${r.card_id}|${localDateKey(t)}`;
        const prev = firsts.get(key);
        if (!prev || new Date(prev.review_time).getTime() > t.getTime()) firsts.set(key, r);
    }
    return [...firsts.values()];
}

/** True retention over the given rows (filter the time window before calling). */
export function computeTrueRetention(rows: RetentionReviewRow[]): RetentionTally {
    return tally(firstReviewsPerCardDay(rows));
}

/** Young (<21d) / mature (≥21d) / overall true retention, same counting rules. */
export function computeRetentionByMaturity(rows: RetentionReviewRow[]): {
    youngRetention: number | null;
    matureRetention: number | null;
    overallRetention: number | null;
} {
    const firsts = firstReviewsPerCardDay(rows);
    const young = firsts.filter((r) => (r.interval_days ?? 0) < MATURE_DAYS);
    const mature = firsts.filter((r) => (r.interval_days ?? 0) >= MATURE_DAYS);
    return {
        youngRetention: tally(young).rate,
        matureRetention: tally(mature).rate,
        overallRetention: tally(firsts).rate,
    };
}

/**
 * Last-30-days and per-month true retention. `months` local calendar months
 * ending with the current one are returned, empty months included (rate null).
 */
export function summarizeTrueRetention(
    rows: RetentionReviewRow[],
    now: Date = new Date(),
    months = 6,
): TrueRetentionSummary {
    const firsts = firstReviewsPerCardDay(rows);
    const since30 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).getTime();
    const last30 = tally(firsts.filter((r) => new Date(r.review_time).getTime() >= since30));

    const byMonth = new Map<string, RetentionReviewRow[]>();
    for (const r of firsts) {
        const key = localDateKey(new Date(r.review_time)).slice(0, 7);
        const list = byMonth.get(key);
        if (list) list.push(r);
        else byMonth.set(key, [r]);
    }
    const monthly: MonthlyRetention[] = [];
    for (let i = months - 1; i >= 0; i--) {
        const key = localDateKey(new Date(now.getFullYear(), now.getMonth() - i, 1)).slice(0, 7);
        monthly.push({ month: key, ...tally(byMonth.get(key) ?? []) });
    }
    return { last30, monthly };
}

export type RetentionStatus = 'on_target' | 'below' | 'above' | 'not_enough_data';

/** Fewer qualifying reviews than this and the rate is too noisy to judge. */
export const MIN_REVIEWS_FOR_STATUS = 20;
/** Within ±2 points of the target counts as on target. */
const TOLERANCE_POINTS = 2;

/** Plain-language verdict for true retention vs the desired retention (0–1). */
export function retentionStatus(tallyValue: RetentionTally, target: number): RetentionStatus {
    if (tallyValue.rate === null || tallyValue.total < MIN_REVIEWS_FOR_STATUS) return 'not_enough_data';
    const targetPct = Math.round(target * 100);
    if (tallyValue.rate < targetPct - TOLERANCE_POINTS) return 'below';
    if (tallyValue.rate > targetPct + TOLERANCE_POINTS) return 'above';
    return 'on_target';
}
