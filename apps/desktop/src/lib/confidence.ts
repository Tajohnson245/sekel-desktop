/**
 * Pre-reveal confidence and hypercorrection (SEKEL-168). Pure so it can be
 * unit-tested without a render or a database.
 *
 * Confidence is an optional tag ("Sure" / "Unsure") the user gives before the
 * answer shows. It never replaces the FSRS 4-button grade and never feeds the
 * scheduler: Brainscape-style confidence-based repetition has no peer-reviewed
 * evaluation, while FSRS does. It drives two things only:
 *   - the hypercorrection moment: an error made with high confidence is the one
 *     most likely to be fixed by feedback (Butterfield & Metcalfe 2001) but
 *     tends to come back if it isn't attended to, so a "Sure" card graded
 *     Again gets a highlighted answer and a quick re-check a few cards later
 *     (practice: no extra review row; FSRS already schedules the relearning);
 *   - calibration feedback on Statistics: how often "Sure" was right versus
 *     "Unsure" (judgments of learning are often miscalibrated — Kornell & Bjork).
 */
import type { Rating } from './types';

/** 1 = sure, 0 = unsure. null = not asked (setting off, or revealed without choosing). */
export type Confidence = 0 | 1;

/** Cards between a confident miss and its re-check (the re-check is the 4th card after). */
export const RECHECK_GAP = 3;

/** A confident miss: marked Sure, then graded Again on a real (non-practice) review. */
export function isConfidentMiss(confidence: Confidence | null | undefined, rating: Rating, practice = false): boolean {
    return !practice && confidence === 1 && rating === 'again';
}

/** A queue entry that is a practice re-check of a confident miss. */
export type RecheckMarked<T> = T & { recheck?: true };

/**
 * Where the re-check of the card at `currentIndex` goes: `gap` cards later,
 * or at the end when fewer cards are left.
 */
export function recheckInsertIndex(currentIndex: number, queueLength: number, gap: number = RECHECK_GAP): number {
    const at = currentIndex + 1 + Math.max(0, Math.floor(gap));
    return Math.min(Math.max(at, currentIndex + 1), queueLength);
}

/**
 * Returns a new queue with a re-check copy of `card` inserted after
 * `currentIndex`. A card that already has a re-check waiting later in the
 * queue doesn't get a second one.
 */
export function insertRecheck<T extends { id: string }>(
    queue: readonly RecheckMarked<T>[],
    currentIndex: number,
    card: T,
    gap: number = RECHECK_GAP,
): { queue: RecheckMarked<T>[]; at: number | null } {
    if (queue.some((c, i) => i > currentIndex && c.id === card.id && c.recheck)) {
        return { queue: queue.slice(), at: null };
    }
    const at = recheckInsertIndex(currentIndex, queue.length, gap);
    const next = queue.slice();
    next.splice(at, 0, { ...card, recheck: true });
    return { queue: next, at };
}

/** Undo of a confident miss: drops its pending re-check (the first one after `afterIndex`). */
export function removeRecheck<T extends { id: string }>(
    queue: readonly RecheckMarked<T>[],
    afterIndex: number,
    cardId: string,
): RecheckMarked<T>[] {
    const i = queue.findIndex((c, idx) => idx > afterIndex && c.id === cardId && c.recheck);
    if (i < 0) return queue.slice();
    const next = queue.slice();
    next.splice(i, 1);
    return next;
}

// ── Calibration ─────────────────────────────────────────────────────────────

/** Tagged reviews needed before the calibration card shows. */
export const MIN_TAGGED_FOR_CALIBRATION = 20;
/** Sure-answers needed before a verdict is given about them. */
export const MIN_SURE_FOR_VERDICT = 10;
/** "Sure" should be right at least this often to count as well calibrated. */
export const SURE_WELL_CALIBRATED = 90;
/** Below this, "Sure" is overconfident. */
export const SURE_OVERCONFIDENT = 80;

export interface CalibrationRow {
    confidence: number | null;
    rating: Rating | string;
}

export interface CalibrationBucket {
    total: number;
    correct: number;
    /** % not graded Again, rounded; null with no reviews. */
    rate: number | null;
}

export type CalibrationVerdict =
    | 'not_enough_data'
    | 'well_calibrated'
    | 'overconfident'
    | 'somewhat_overconfident'
    | 'underconfident';

export interface CalibrationSummary {
    days: number;
    /** Reviews with a confidence tag in the window. */
    tagged: number;
    sure: CalibrationBucket;
    unsure: CalibrationBucket;
    /** Marked Sure, graded Again. */
    confidentMisses: number;
    verdict: CalibrationVerdict;
}

function bucket(total: number, correct: number): CalibrationBucket {
    return { total, correct, rate: total > 0 ? Math.round((correct / total) * 100) : null };
}

/**
 * % correct when Sure vs when Unsure, the confident-miss count and a verdict.
 * "Correct" = not graded Again (the same pass/fail split as true retention).
 * Rows without a confidence tag are ignored.
 */
export function summarizeCalibration(rows: readonly CalibrationRow[], days: number): CalibrationSummary {
    let sureTotal = 0;
    let sureCorrect = 0;
    let unsureTotal = 0;
    let unsureCorrect = 0;
    for (const r of rows) {
        if (r.confidence !== 0 && r.confidence !== 1) continue;
        const correct = r.rating !== 'again';
        if (r.confidence === 1) {
            sureTotal++;
            if (correct) sureCorrect++;
        } else {
            unsureTotal++;
            if (correct) unsureCorrect++;
        }
    }
    const sure = bucket(sureTotal, sureCorrect);
    const unsure = bucket(unsureTotal, unsureCorrect);
    const tagged = sureTotal + unsureTotal;
    return {
        days,
        tagged,
        sure,
        unsure,
        confidentMisses: sureTotal - sureCorrect,
        verdict: calibrationVerdict(tagged, sure, unsure),
    };
}

export function calibrationVerdict(tagged: number, sure: CalibrationBucket, unsure: CalibrationBucket): CalibrationVerdict {
    if (tagged < MIN_TAGGED_FOR_CALIBRATION || sure.rate === null || sure.total < MIN_SURE_FOR_VERDICT) {
        return 'not_enough_data';
    }
    if (sure.rate < SURE_OVERCONFIDENT) return 'overconfident';
    if (sure.rate < SURE_WELL_CALIBRATED) return 'somewhat_overconfident';
    // Right when sure, and nearly as right when unsure: the doubts were unfounded.
    if (unsure.rate !== null && unsure.total >= MIN_SURE_FOR_VERDICT && unsure.rate >= SURE_WELL_CALIBRATED) {
        return 'underconfident';
    }
    return 'well_calibrated';
}
