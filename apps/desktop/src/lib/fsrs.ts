/**
 * FSRS (Free Spaced Repetition Scheduler) wrapper
 * Uses ts-fsrs with the user's desired retention and either the default
 * FSRS-6 weights or the user's personalized ones (SEKEL-170).
 */

import {
    fsrs,
    generatorParameters,
    FSRS,
    Card as FSRSCard,
    Rating as FSRSRating,
    Grade,
    State,
    RecordLog,
} from 'ts-fsrs';
import type { Card, CardState, Rating, CardUpdate } from './types';

// ─────────────────────────────────────────────────────────────────
// FSRS Parameters
// ─────────────────────────────────────────────────────────────────
/**
 * Desired retention: the probability of recalling a card when it comes due.
 * The user picks it in Settings → Study (SEKEL-163); 0.90 is the FSRS
 * recommendation. The workload curve rises steeply above ~0.90, so the
 * control stops at 0.95, and below 0.80 too much is forgotten to be useful.
 */
export const DEFAULT_TARGET_RETENTION = 0.9;
export const MIN_TARGET_RETENTION = 0.8;
export const MAX_TARGET_RETENTION = 0.95;

/** Clamps to [0.80, 0.95] in 0.01 steps; anything unusable falls back to 0.90. */
export function clampTargetRetention(value: unknown): number {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_TARGET_RETENTION;
    const clamped = Math.min(MAX_TARGET_RETENTION, Math.max(MIN_TARGET_RETENTION, n));
    return Math.round(clamped * 100) / 100;
}

/** 21 finite numbers (FSRS-6 weights), or null for "use the defaults". */
function validWeights(w: readonly number[] | null | undefined): number[] | null {
    if (!Array.isArray(w) || w.length !== 21) return null;
    const out = w.map(Number);
    return out.every((x) => Number.isFinite(x)) ? out : null;
}

let desiredRetention = DEFAULT_TARGET_RETENTION;
/** Personalized FSRS-6 weights (SEKEL-170); null = the ts-fsrs defaults. */
let personalizedWeights: number[] | null = null;

/**
 * A scheduler for the given desired retention. Fuzz off only for simulations.
 * `w`: FSRS-6 weights — omitted: the personalized weights in effect (if any);
 * null: the defaults.
 */
export function createScheduler(retention: number, opts: { fuzz?: boolean; w?: readonly number[] | null } = {}): FSRS {
    const w = opts.w === undefined ? personalizedWeights : validWeights(opts.w);
    return fsrs(generatorParameters({
        request_retention: clampTargetRetention(retention),
        maximum_interval: 36500, // max 100 years between reviews
        enable_fuzz: opts.fuzz ?? true, // add randomness to prevent same-day clusters
        ...(w ? { w } : {}),
    }));
}

let scheduler: FSRS = createScheduler(desiredRetention);

/**
 * Schedule with personalized FSRS-6 weights, or null for the defaults
 * (SEKEL-170). Like the retention, only intervals chosen from now on change.
 * Returns whether personalized weights are in effect.
 */
export function setPersonalizedWeights(w: readonly number[] | null): boolean {
    const next = validWeights(w);
    const prev = personalizedWeights;
    const same = next === null ? prev === null : !!prev && next.every((x, i) => x === prev[i]);
    if (!same) {
        personalizedWeights = next;
        scheduler = createScheduler(desiredRetention);
    }
    return personalizedWeights !== null;
}

/** The personalized weights in effect, or null when scheduling with the defaults. */
export function getPersonalizedWeights(): number[] | null {
    return personalizedWeights ? [...personalizedWeights] : null;
}

/**
 * Sets the retention every future scheduling call uses. Only intervals chosen
 * from now on change — FSRS does not rewrite due dates already set.
 */
export function setDesiredRetention(value: number): number {
    const next = clampTargetRetention(value);
    if (next !== desiredRetention) {
        desiredRetention = next;
        scheduler = createScheduler(next);
    }
    return desiredRetention;
}

/** The retention the scheduler currently targets. */
export function getDesiredRetention(): number {
    return desiredRetention;
}

// ─────────────────────────────────────────────────────────────────
// Rating conversion (using Grade which excludes Manual)
// ─────────────────────────────────────────────────────────────────
const _RATING_MAP: Record<Rating, Grade> = {
    again: FSRSRating.Again,
    hard: FSRSRating.Hard,
    good: FSRSRating.Good,
    easy: FSRSRating.Easy,
};

// Exported for future use
export { _RATING_MAP as RATING_MAP };

// ─────────────────────────────────────────────────────────────────
// State conversion
// ─────────────────────────────────────────────────────────────────
const STATE_MAP: Record<CardState, State> = {
    new: State.New,
    learning: State.Learning,
    review: State.Review,
    relearning: State.Relearning,
};

const STATE_REVERSE_MAP: Record<State, CardState> = {
    [State.New]: 'new',
    [State.Learning]: 'learning',
    [State.Review]: 'review',
    [State.Relearning]: 'relearning',
};

// ─────────────────────────────────────────────────────────────────
// Convert between app Card and FSRS Card
// ─────────────────────────────────────────────────────────────────
function toFSRSCard(card: Card): FSRSCard {
    return {
        due: new Date(card.due),
        stability: card.stability,
        difficulty: card.difficulty,
        elapsed_days: card.elapsed_days,
        scheduled_days: card.scheduled_days,
        reps: card.reps,
        lapses: card.lapses,
        state: STATE_MAP[card.state],
        last_review: card.last_review ? new Date(card.last_review) : undefined,
        // Which (re)learning step the card is on. Must round-trip through the
        // DB: resetting it to 0 on every load re-scheduled a learning card rated
        // Good onto the same step forever, so it never graduated.
        learning_steps: card.learning_steps ?? 0,
    };
}

function fromFSRSCard(fsrsCard: FSRSCard): CardUpdate {
    return {
        due: fsrsCard.due.toISOString(),
        stability: fsrsCard.stability,
        difficulty: fsrsCard.difficulty,
        elapsed_days: fsrsCard.elapsed_days,
        scheduled_days: fsrsCard.scheduled_days,
        reps: fsrsCard.reps,
        lapses: fsrsCard.lapses,
        state: STATE_REVERSE_MAP[fsrsCard.state],
        last_review: fsrsCard.last_review?.toISOString() ?? null,
        learning_steps: fsrsCard.learning_steps,
    };
}

// ─────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────

/**
 * Get all possible scheduling outcomes for a card
 * Returns updates for each rating option (again, hard, good, easy)
 */
export function getSchedulingOptions(card: Card): Record<Rating, CardUpdate> {
    const fsrsCard = toFSRSCard(card);
    const now = new Date();
    const log: RecordLog = scheduler.repeat(fsrsCard, now);

    return {
        again: fromFSRSCard(log[FSRSRating.Again].card),
        hard: fromFSRSCard(log[FSRSRating.Hard].card),
        good: fromFSRSCard(log[FSRSRating.Good].card),
        easy: fromFSRSCard(log[FSRSRating.Easy].card),
    };
}

/**
 * Schedule a card based on user rating
 * Returns the updated card fields to persist
 */
export function scheduleCard(card: Card, rating: Rating): CardUpdate {
    const options = getSchedulingOptions(card);
    return options[rating];
}

/**
 * Get the current retrievability (memory retention) of a card
 * Returns a value between 0 and 1 (0% to 100% recall probability)
 */
export function getRetrievability(card: Card, now: Date = new Date()): number {
    if (card.state === 'new') {
        return 0;
    }

    const fsrsCard = toFSRSCard(card);
    return scheduler.get_retrievability(fsrsCard, now, false);
}

/**
 * Create a new card with initial FSRS state
 */
export function createInitialCardState(): Pick<Card, 'state' | 'due' | 'stability' | 'difficulty' | 'elapsed_days' | 'scheduled_days' | 'reps' | 'lapses' | 'last_review'> {
    return {
        state: 'new',
        due: new Date().toISOString(),
        stability: 0,
        difficulty: 0,
        elapsed_days: 0,
        scheduled_days: 0,
        reps: 0,
        lapses: 0,
        last_review: null,
    };
}

/**
 * Get human-readable interval for next review
 */
export function formatInterval(days: number): string {
    if (days < 1) {
        const minutes = Math.round(days * 24 * 60);
        if (minutes < 60) {
            return `${minutes}m`;
        }
        return `${Math.round(minutes / 60)}h`;
    }
    if (days < 30) {
        return `${Math.round(days)}d`;
    }
    if (days < 365) {
        return `${Math.round(days / 30)}mo`;
    }
    return `${(days / 365).toFixed(1)}y`;
}

// Re-export types for convenience
export type { Rating, CardState } from './types';
