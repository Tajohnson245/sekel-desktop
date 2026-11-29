/**
 * Workload preview for the desired-retention setting (SEKEL-163): how many
 * reviews a day the next N days hold if FSRS targets a given retention.
 *
 * The user's real (unsuspended) cards are simulated forward with ts-fsrs.
 * Each card keeps its current due date — changing the target only affects
 * intervals chosen from then on, exactly like the live scheduler — and every
 * review after that is scheduled with the candidate retention. New cards are
 * introduced at the user's daily pace while any are left.
 *
 * Recall is drawn against the card's FSRS retrievability at review time with a
 * seeded RNG, and the k-th review of a card uses the same random draw for
 * every candidate retention (common random numbers), so comparisons between
 * targets are stable and not noise. Pass = Good, fail = Again.
 */
import { createEmptyCard, Rating, State, type Card as FSRSCard, type FSRS, type Grade } from 'ts-fsrs';
import { createScheduler } from './fsrs';

export interface SimCard {
    state: 'new' | 'learning' | 'review' | 'relearning';
    due: string;
    stability: number;
    difficulty: number;
    elapsed_days: number;
    scheduled_days: number;
    reps: number;
    lapses: number;
    last_review: string | null;
    learning_steps?: number | null;
}

export interface WorkloadInput {
    /** Started (non-new) unsuspended cards. Buried cards: pass due = when they come back. */
    cards: SimCard[];
    /** Unsuspended cards never studied. */
    newAvailable: number;
    /** New cards introduced per day. */
    newPerDay: number;
    days?: number;
    now?: Date;
    /** FSRS-6 weights to simulate with (SEKEL-170): null = defaults, omitted = whatever the scheduler uses now. */
    w?: readonly number[] | null;
}

export interface WorkloadResult {
    retention: number;
    /** Reviews in the window (learning steps included). */
    totalReviews: number;
    /** Average reviews per day over the window, rounded. */
    perDay: number;
    days: number;
    /** Number of started cards simulated (after sampling). */
    cardsSimulated: number;
}

const DAY_MS = 86_400_000;
/** Above this many started cards, simulate an even sample and scale up. */
export const MAX_SIM_CARDS = 12_000;
/** First-sight pass rate for a brand-new card (target-independent). */
const NEW_CARD_PASS = 0.75;
/** Safety cap on simulated reviews per card in the window. */
const MAX_STEPS_PER_CARD = 120;

const STATE: Record<SimCard['state'], State> = {
    new: State.New,
    learning: State.Learning,
    review: State.Review,
    relearning: State.Relearning,
};

/** mulberry32 — small, fast, deterministic. */
function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function toFsrs(c: SimCard): FSRSCard {
    return {
        due: new Date(c.due),
        stability: c.stability,
        difficulty: c.difficulty,
        elapsed_days: c.elapsed_days,
        scheduled_days: c.scheduled_days,
        reps: c.reps,
        lapses: c.lapses,
        state: STATE[c.state] ?? State.Review,
        last_review: c.last_review ? new Date(c.last_review) : undefined,
        learning_steps: c.learning_steps ?? 0,
    };
}

/** Counts the reviews one card generates in [start, end). */
function simulateCard(
    scheduler: FSRS,
    initial: FSRSCard,
    firstAt: number,
    start: number,
    end: number,
    seed: number,
): number {
    const draw = rng(seed);
    let card = initial;
    let t = Math.max(firstAt, start);
    let count = 0;
    for (let step = 0; step < MAX_STEPS_PER_CARD && t < end; step++) {
        count++;
        const when = new Date(t);
        const pRecall = card.state === State.New
            ? NEW_CARD_PASS
            : scheduler.get_retrievability(card, when, false);
        const grade: Grade = draw() < pRecall ? Rating.Good : Rating.Again;
        card = scheduler.next(card, when, grade).card;
        // Never schedule into the past, and at least a minute ahead.
        t = Math.max(card.due.getTime(), t + 60_000);
    }
    return count;
}

/** Simulates the workload for one desired retention. */
export function simulateWorkload(input: WorkloadInput, retention: number): WorkloadResult {
    const days = Math.max(1, Math.floor(input.days ?? 30));
    const now = input.now ?? new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const end = start + days * DAY_MS;
    const scheduler = createScheduler(retention, { fuzz: false, w: input.w });
    // Reviews today happen "now", not at midnight, so retrievability isn't overstated.
    const nowMs = Math.max(start, now.getTime());

    const all = input.cards;
    const stride = all.length > MAX_SIM_CARDS ? all.length / MAX_SIM_CARDS : 1;
    let total = 0;
    let simulated = 0;
    for (let i = 0; i < all.length; i += stride) {
        const idx = Math.floor(i);
        const c = all[idx];
        const due = new Date(c.due).getTime();
        if (Number.isNaN(due) || due >= end) { simulated++; continue; }
        total += simulateCard(scheduler, toFsrs(c), Math.max(due, nowMs), start, end, idx + 1);
        simulated++;
    }
    if (stride > 1 && simulated > 0) total = total * (all.length / simulated);

    // New cards: newPerDay introduced each day (midday) while any are left.
    const perDay = Math.max(0, Math.floor(input.newPerDay));
    let remaining = Math.max(0, Math.floor(input.newAvailable));
    let newSeed = 1_000_003;
    for (let d = 0; d < days && remaining > 0 && perDay > 0; d++) {
        const intro = Math.max(nowMs, start + d * DAY_MS + DAY_MS / 2);
        const n = Math.min(perDay, remaining);
        remaining -= n;
        for (let k = 0; k < n; k++) {
            total += simulateCard(scheduler, createEmptyCard(new Date(intro)), intro, start, end, newSeed++);
        }
    }

    const rounded = Math.round(total);
    return {
        retention,
        totalReviews: rounded,
        perDay: Math.round(rounded / days),
        days,
        cardsSimulated: simulated,
    };
}

/** Percent change of `value` against `baseline` (rounded), or null if no baseline. */
export function workloadDeltaPct(value: number, baseline: number): number | null {
    if (!(baseline > 0)) return null;
    return Math.round(((value - baseline) / baseline) * 100);
}
