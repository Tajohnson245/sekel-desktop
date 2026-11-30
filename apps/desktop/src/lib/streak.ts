/**
 * Forgiving study streak — pure and dependency-free so the renderer (Dashboard)
 * and the main process (streak notification) compute the exact same thing.
 *
 * Why forgiving: showing people a broken streak lowers re-engagement, and making
 * the streak repairable softens that (Silverman & Barasch 2023). Duolingo-style
 * streak freezes are the familiar mechanism:
 *
 *   • A day is "kept" if the user studied OR a freeze covered it.
 *   • Each user holds up to MAX_FREEZES freezes. One auto-applies to each missed
 *     day while a streak is running; when none are left the streak ends.
 *   • Freezes are earned back: one per EARN_EVERY consecutive studied days,
 *     capped at MAX_FREEZES.
 *   • Today never counts as missed — the day isn't over yet.
 *
 * Nothing is persisted: freeze state is replayed deterministically from the list
 * of local study dates, so it follows the review history across devices for free.
 */

import { addDaysToDateKey } from './localDate';

export const MAX_FREEZES = 2;
export const EARN_EVERY = 7;

export type WeekDayStatus = 'studied' | 'frozen' | 'missed' | 'today' | 'future';

export interface WeekDay {
    /** Local 'YYYY-MM-DD'. */
    date: string;
    status: WeekDayStatus;
}

export type StreakStatus =
    /** Studied today — streak is safe. */
    | 'done_today'
    /** A streak is running and today is still open. */
    | 'pending'
    /** Had a streak before but it ended — show "start a new streak", never "lost". */
    | 'restart'
    /** Never studied (in the window). */
    | 'none';

export interface StreakResult {
    /** Studied days in the current run. Frozen days keep the run alive but don't add to it. */
    current: number;
    /** Days in the current run that a freeze covered, oldest first. */
    freezesUsedDates: string[];
    /** Freezes ready to cover the next missed day. */
    freezesAvailable: number;
    /** Monday → Sunday of the week containing `today`. */
    weekDays: WeekDay[];
    /** Studied days in that week (frozen days don't count toward the weekly goal). */
    weekStudiedCount: number;
    status: StreakStatus;
    /** Whole days since the last study day before today; null if never studied. */
    daysSinceLastStudy: number | null;
}

export interface StreakOptions {
    maxFreezes?: number;
    earnEvery?: number;
    /** Freezes a user starts with on their first study day. Defaults to maxFreezes. */
    initialFreezes?: number;
}

/** Whole days from a → b for 'YYYY-MM-DD' keys (calendar arithmetic, DST-safe). */
export function daysBetween(a: string, b: string): number {
    const [ay, am, ad] = a.split('-').map(Number);
    const [by, bm, bd] = b.split('-').map(Number);
    return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** Monday of the week containing a 'YYYY-MM-DD' date. */
export function weekStart(date: string): string {
    const [y, m, d] = date.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
    return addDaysToDateKey(date, -((dow + 6) % 7));
}

/**
 * @param studyDates local 'YYYY-MM-DD' days with at least one review (any order, duplicates ok)
 * @param today      local 'YYYY-MM-DD' for "now"
 */
export function computeStreak(studyDates: string[], today: string, opts: StreakOptions = {}): StreakResult {
    const maxFreezes = opts.maxFreezes ?? MAX_FREEZES;
    const earnEvery = opts.earnEvery ?? EARN_EVERY;
    const initialFreezes = Math.min(opts.initialFreezes ?? maxFreezes, maxFreezes);

    // Ignore anything after today (clock skew / synced future rows).
    const studied = new Set(studyDates.filter(d => d <= today));
    const sorted = [...studied].sort();
    const studiedToday = studied.has(today);

    let run = 0;
    let freezes = initialFreezes;
    let consecutive = 0;
    let usedInRun: string[] = [];
    const frozenAll = new Set<string>();

    if (sorted.length > 0) {
        // Replay every day from the first study day through yesterday.
        for (let day = sorted[0]; day < today; day = addDaysToDateKey(day, 1)) {
            if (studied.has(day)) {
                run++;
                consecutive++;
                if (consecutive % earnEvery === 0 && freezes < maxFreezes) freezes++;
            } else {
                consecutive = 0;
                if (run > 0 && freezes > 0) {
                    freezes--;
                    usedInRun.push(day);
                    frozenAll.add(day);
                } else if (run > 0) {
                    run = 0;
                    usedInRun = [];
                }
            }
        }
        if (studiedToday) {
            run++;
            consecutive++;
            if (consecutive % earnEvery === 0 && freezes < maxFreezes) freezes++;
        }
    }

    const start = weekStart(today);
    const weekDays: WeekDay[] = [];
    let weekStudiedCount = 0;
    for (let i = 0; i < 7; i++) {
        const date = addDaysToDateKey(start, i);
        let status: WeekDayStatus;
        if (studied.has(date)) status = 'studied';
        else if (date > today) status = 'future';
        else if (date === today) status = 'today';
        else if (frozenAll.has(date)) status = 'frozen';
        else status = 'missed';
        if (status === 'studied') weekStudiedCount++;
        weekDays.push({ date, status });
    }

    const lastBeforeToday = [...sorted].reverse().find(d => d < today) ?? null;
    const daysSinceLastStudy = studiedToday ? 0 : lastBeforeToday ? daysBetween(lastBeforeToday, today) : null;

    let status: StreakStatus;
    if (studiedToday) status = 'done_today';
    else if (run > 0) status = 'pending';
    else if (sorted.length > 0) status = 'restart';
    else status = 'none';

    return {
        current: run,
        freezesUsedDates: usedInRun,
        freezesAvailable: freezes,
        weekDays,
        weekStudiedCount,
        status,
        daysSinceLastStudy,
    };
}
