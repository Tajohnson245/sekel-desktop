/**
 * Focus-session wrapper (SEKEL-167): the pure parts behind the session goal,
 * the break nudge and the honest "active study time" they both rely on.
 *
 * Evidence (reports/Study app UX best practices.md): fixed breaks (e.g. 24 min
 * of work / 6 min of rest) left students less fatigued and more concentrated
 * than self-timed breaks, with the same work done in less time (Biwer et al.,
 * 2023, n = 87). A 2025 follow-up saw fatigue climb faster, so the nudge is a
 * suggestion the user can switch off, never a lock.
 */
import type { RatingLogEntry } from './sessionRecap';

// ── Active study time ────────────────────────────────────────────────────────

/** No input for longer than this pauses the clock: a walk-away isn't study time. */
export const IDLE_CUTOFF_MS = 60_000;

/**
 * Wall-clock study time minus idle stretches and breaks. Time is credited up to
 * IDLE_CUTOFF_MS after the last input; a paused clock (on a break) credits
 * nothing. Immutable: every function returns the next state.
 */
export interface ActiveClock {
    activeMs: number;
    /** Instant up to which time has been accounted for. */
    lastTick: number;
    lastInput: number;
    paused: boolean;
}

export function createActiveClock(now: number): ActiveClock {
    return { activeMs: 0, lastTick: now, lastInput: now, paused: false };
}

/** Accounts for the time since the last tick. */
export function tickClock(c: ActiveClock, now: number): ActiveClock {
    if (now <= c.lastTick) return c;
    if (c.paused) return { ...c, lastTick: now };
    const creditUntil = Math.min(now, c.lastInput + IDLE_CUTOFF_MS);
    const credit = Math.max(0, creditUntil - c.lastTick);
    return { ...c, activeMs: c.activeMs + credit, lastTick: now };
}

/** A key press, click or pointer move: the user is here. */
export function noteInput(c: ActiveClock, now: number): ActiveClock {
    const ticked = tickClock(c, now);
    return { ...ticked, lastInput: Math.max(ticked.lastInput, now) };
}

export function pauseClock(c: ActiveClock, now: number): ActiveClock {
    if (c.paused) return c;
    return { ...tickClock(c, now), paused: true };
}

/** Resuming counts as input: the user just came back. */
export function resumeClock(c: ActiveClock, now: number): ActiveClock {
    if (!c.paused) return c;
    return { ...c, paused: false, lastTick: now, lastInput: now };
}

// ── Break nudge ──────────────────────────────────────────────────────────────

/** Settings choices, in minutes of active study; 0 = off. */
export const BREAK_INTERVAL_OPTIONS = [0, 25, 45, 60] as const;
export type BreakInterval = typeof BREAK_INTERVAL_OPTIONS[number];
/**
 * On by default at 25 minutes: the nudge is one dismissible banner between
 * cards, cheap to ignore, and the fixed-break evidence is the stronger half of
 * a mixed picture. One click in Settings turns it off.
 */
export const DEFAULT_BREAK_INTERVAL: BreakInterval = 25;
export const BREAK_LENGTH_MS = 5 * 60_000;

export function normalizeBreakInterval(value: unknown): BreakInterval {
    const n = Number(value);
    return (BREAK_INTERVAL_OPTIONS as readonly number[]).includes(n) ? (n as BreakInterval) : DEFAULT_BREAK_INTERVAL;
}

/**
 * Should the break banner show now? Only asked between cards (when the next
 * card comes up), so it never interrupts a card. `sinceActiveMs` is the active
 * time at the session start, the last break, or the last "Keep going".
 */
export function isBreakDue(params: {
    activeMs: number;
    sinceActiveMs: number;
    intervalMinutes: number;
}): boolean {
    const { activeMs, sinceActiveMs, intervalMinutes } = params;
    if (!intervalMinutes || intervalMinutes <= 0) return false;
    return activeMs - sinceActiveMs >= intervalMinutes * 60_000;
}

/** Whole minutes of active study, for the banner copy ("25 minutes in"). */
export function activeMinutes(activeMs: number): number {
    return Math.floor(activeMs / 60_000);
}

/** "4:05" — a break countdown label. */
export function formatCountdown(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
}

// ── Session goal ─────────────────────────────────────────────────────────────

/** "Today's goal: clear N reviews + M new". */
export interface SessionGoal {
    reviews: number;
    newCards: number;
}

/**
 * The default goal is the session's own queue — the same numbers the today
 * CTA showed (it launches this queue). Learning / relearning cards count as
 * reviews: they're due work, not new material.
 */
export function goalFromQueue(cards: ReadonlyArray<{ state: string }>): SessionGoal {
    let reviews = 0;
    let newCards = 0;
    for (const c of cards) {
        if (c.state === 'new') newCards++;
        else reviews++;
    }
    return { reviews, newCards };
}

/** Clamps an edited goal to what the queue can actually serve. */
export function clampGoal(goal: SessionGoal, max: SessionGoal): SessionGoal {
    const fit = (v: number, hi: number) => Math.max(0, Math.min(hi, Math.floor(Number.isFinite(v) ? v : 0)));
    return { reviews: fit(goal.reviews, max.reviews), newCards: fit(goal.newCards, max.newCards) };
}

export interface GoalProgress {
    reviewsDone: number;
    newDone: number;
    /** Progress units: each part counts up to its own target. */
    done: number;
    total: number;
    /** 0–1 */
    fraction: number;
    met: boolean;
}

/**
 * Progress toward the goal from the session's rating log. Each graded card
 * counts once (Undo pops the log); extra reviews don't make up for missing new
 * cards, so each part is capped at its own target. Practice grades (the misses
 * pass) don't count: nothing was cleared.
 */
export function goalProgress(goal: SessionGoal, log: readonly RatingLogEntry[]): GoalProgress {
    let reviewsDone = 0;
    let newDone = 0;
    for (const e of log) {
        if (e.practice) continue;
        if (e.wasNew) newDone++;
        else reviewsDone++;
    }
    const total = goal.reviews + goal.newCards;
    const done = Math.min(reviewsDone, goal.reviews) + Math.min(newDone, goal.newCards);
    return {
        reviewsDone,
        newDone,
        done,
        total,
        fraction: total > 0 ? done / total : 0,
        met: total > 0 && done >= total,
    };
}
