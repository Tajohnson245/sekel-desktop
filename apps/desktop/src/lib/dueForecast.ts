/**
 * Backlog-honest due forecast (SEKEL-163). Overdue cards are not dropped or
 * spread out: they are part of today's work, shown as their own segment of
 * today's bar. Suspended cards are filtered out by the caller (SQL); a buried
 * card counts on the day it comes back, not on its original due day.
 *
 * Pure and dependency-free — main process and tests share it.
 */
import { localDateKey } from './localDate';

export interface ForecastCard {
    due: string;
    buried_until?: string | null;
}

export interface ForecastDay {
    /** Local 'YYYY-MM-DD'. */
    date: string;
    /** Cards already overdue at the start of today (day 0 only). */
    overdue: number;
    /** Cards coming due on this day. */
    due: number;
}

/**
 * Buckets cards into `days` local calendar days starting today. Day 0 holds
 * every card due before tomorrow: `overdue` for those due before today's
 * midnight, `due` for the rest of today. Cards due after the window are left out.
 */
export function bucketDueForecast(cards: ForecastCard[], now: Date = new Date(), days = 30): ForecastDay[] {
    const out: ForecastDay[] = [];
    const starts: number[] = [];
    for (let i = 0; i <= days; i++) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
        starts.push(d.getTime());
        if (i < days) out.push({ date: localDateKey(d), overdue: 0, due: 0 });
    }
    if (days <= 0) return out;
    const todayStart = starts[0];
    const windowEnd = starts[days];

    for (const c of cards) {
        let due = new Date(c.due).getTime();
        if (Number.isNaN(due)) continue;
        if (c.buried_until) {
            const back = new Date(c.buried_until).getTime();
            if (!Number.isNaN(back) && back > due) due = back;
        }
        if (due >= windowEnd) continue;
        if (due < todayStart) {
            out[0].overdue++;
            continue;
        }
        // Linear scan is fine for 30 buckets; binary search would be noise.
        for (let i = 0; i < days; i++) {
            if (due < starts[i + 1]) {
                out[i].due++;
                break;
            }
        }
    }
    return out;
}

export interface ExamCoverageInput {
    /** Studyable cards never seen yet. */
    unseen: number;
    /** New cards introduced per day. */
    newPerDay: number;
    /** Study days left before the exam (today included). */
    daysLeft: number;
}

export interface ExamCoverage {
    /** 0–100. */
    coveragePct: number;
    onTrack: boolean;
    /** Days needed to see every unseen card at the current pace (null if never). */
    daysNeeded: number | null;
}

/** Will every card be seen at least once before the exam at the current new-card pace? */
export function projectExamCoverage({ unseen, newPerDay, daysLeft }: ExamCoverageInput): ExamCoverage {
    const u = Math.max(0, Math.floor(unseen));
    const rate = Math.max(0, newPerDay);
    const left = Math.max(0, Math.floor(daysLeft));
    if (u === 0) return { coveragePct: 100, onTrack: true, daysNeeded: 0 };
    const daysNeeded = rate > 0 ? Math.ceil(u / rate) : null;
    const coverable = Math.min(u, rate * left);
    const coveragePct = Math.min(100, Math.floor((coverable / u) * 100));
    return { coveragePct, onTrack: daysNeeded !== null && daysNeeded <= left, daysNeeded };
}
