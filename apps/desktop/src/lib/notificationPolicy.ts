/**
 * Reminder-notification policy — pure functions, no Electron imports, so the
 * scheduler in ipc/notifications.ts stays thin and this logic is unit-tested.
 *
 * Evidence:
 *   • Rotating copy with a recency penalty beat a fixed message for re-engagement
 *     (Yancey & Settles, KDD 2020) → pick among several variants, never one of
 *     the last RECENT_EXCLUDE used for that reminder type.
 *   • Duolingo caps volume for users who keep ignoring reminders → back off:
 *     after IGNORED_TO_DAILY consecutive ignored reminders send at most one per
 *     day, after IGNORED_TO_WEEKLY send only a weekly digest. Any study resets.
 */

export const RECENT_EXCLUDE = 2;
/** A reminder counts as ignored if no review lands within this many hours of it. */
export const IGNORE_WINDOW_HOURS = 4;
export const IGNORED_TO_DAILY = 3;
export const IGNORED_TO_WEEKLY = 7;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** A "session active" flag older than this is treated as stale (renderer crashed, etc.). */
export const SESSION_STALE_MS = 3 * 60 * 60 * 1000;

export type ReminderType = 'due' | 'streak' | 'digest' | 'celebrate';
export type ReminderTier = 'normal' | 'daily' | 'weekly';

export interface ReminderState {
    /** Consecutive reminders with no study inside the ignore window. */
    ignoredCount: number;
    /** ISO time the last reminder was actually shown. */
    lastReminderAt: string | null;
    /** ISO time of a shown reminder still inside its ignore window (not yet judged). */
    pendingSince: string | null;
    /** Most-recent-last variant indices used per reminder type. */
    recentVariants: Partial<Record<ReminderType, number[]>>;
}

export const INITIAL_REMINDER_STATE: ReminderState = {
    ignoredCount: 0,
    lastReminderAt: null,
    pendingSince: null,
    recentVariants: {},
};

/**
 * Pick a variant index in [0, count) that isn't one of the last `exclude` used.
 * Falls back to the least-recent option when every variant is excluded.
 */
export function pickVariant(count: number, recent: number[], rng: () => number = Math.random, exclude = RECENT_EXCLUDE): number {
    if (count <= 1) return 0;
    const blocked = new Set(recent.slice(-exclude));
    const options = Array.from({ length: count }, (_, i) => i).filter(i => !blocked.has(i));
    if (options.length === 0) return recent[recent.length - exclude] ?? 0;
    return options[Math.min(options.length - 1, Math.floor(rng() * options.length))];
}

/** Record a used variant, keeping a short most-recent-last history. */
export function rememberVariant(state: ReminderState, type: ReminderType, index: number): ReminderState {
    const prev = state.recentVariants[type] ?? [];
    return {
        ...state,
        recentVariants: { ...state.recentVariants, [type]: [...prev, index].slice(-RECENT_EXCLUDE) },
    };
}

export function tierFor(ignoredCount: number): ReminderTier {
    if (ignoredCount >= IGNORED_TO_WEEKLY) return 'weekly';
    if (ignoredCount >= IGNORED_TO_DAILY) return 'daily';
    return 'normal';
}

/**
 * Fold in what happened since the last reminder:
 *   • any review after the last reminder → reset the ignored counter;
 *   • a pending reminder whose window elapsed with no review → ignored + 1.
 */
export function evaluateEngagement(
    state: ReminderState,
    now: Date,
    lastStudyAt: string | null,
    windowHours = IGNORE_WINDOW_HOURS,
): ReminderState {
    const studyMs = lastStudyAt ? Date.parse(lastStudyAt) : NaN;
    const anchor = state.pendingSince ?? state.lastReminderAt;
    if (anchor && Number.isFinite(studyMs) && studyMs >= Date.parse(anchor)) {
        return { ...state, ignoredCount: 0, pendingSince: null };
    }
    if (state.pendingSince && now.getTime() - Date.parse(state.pendingSince) >= windowHours * 3_600_000) {
        return { ...state, ignoredCount: state.ignoredCount + 1, pendingSince: null };
    }
    return state;
}

export interface ReminderDecision {
    send: boolean;
    /** Which copy pool to draw from when sending. */
    type: ReminderType | null;
    reason: 'session_active' | 'nothing_due' | 'daily_cap' | 'weekly_cap' | 'ok';
    tier: ReminderTier;
}

/**
 * Decide whether a reminder slot (one of the user's configured times) should
 * actually notify. `localDay` is a function so tests can control time zones.
 */
export function decideReminder(params: {
    state: ReminderState;
    now: Date;
    dueCount: number;
    sessionActive: boolean;
    /** Running streak with today still open — prefer the "keep it going" copy. */
    streakPending: boolean;
    localDay?: (d: Date) => string;
}): ReminderDecision {
    const { state, now, dueCount, sessionActive, streakPending } = params;
    const localDay = params.localDay ?? ((d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
    const tier = tierFor(state.ignoredCount);

    if (sessionActive) return { send: false, type: null, reason: 'session_active', tier };
    if (dueCount <= 0) return { send: false, type: null, reason: 'nothing_due', tier };

    const last = state.lastReminderAt ? new Date(state.lastReminderAt) : null;
    if (tier === 'weekly') {
        if (last && now.getTime() - last.getTime() < WEEK_MS) {
            return { send: false, type: null, reason: 'weekly_cap', tier };
        }
        return { send: true, type: 'digest', reason: 'ok', tier };
    }
    if (tier === 'daily' && last && localDay(last) === localDay(now)) {
        return { send: false, type: null, reason: 'daily_cap', tier };
    }
    return { send: true, type: streakPending ? 'streak' : 'due', reason: 'ok', tier };
}

/** State after a reminder was shown. */
export function recordSent(state: ReminderState, now: Date, type: ReminderType, variant: number): ReminderState {
    return rememberVariant({ ...state, lastReminderAt: now.toISOString(), pendingSince: now.toISOString() }, type, variant);
}

export function isSessionActive(activeSince: number | null, now: number): boolean {
    return activeSince !== null && now - activeSince < SESSION_STALE_MS;
}
