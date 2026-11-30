import { describe, it, expect } from 'vitest';
import { computeStreak, weekStart, daysBetween } from '../lib/streak';
import { addDaysToDateKey } from '../lib/localDate';

// Sunday 2026-11-29 — the week strip runs Mon 2026-11-23 … Sun 2026-11-29.
const TODAY = '2026-11-29';
const d = (offset: number) => addDaysToDateKey(TODAY, offset);
/** Consecutive study days from `from` to `to` (offsets relative to TODAY, inclusive). */
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => d(from + i));

describe('date helpers', () => {
    it('weekStart returns the Monday of the week', () => {
        expect(weekStart('2026-11-29')).toBe('2026-11-23'); // Sunday
        expect(weekStart('2026-11-23')).toBe('2026-11-23'); // Monday
        expect(weekStart('2026-03-04')).toBe('2026-03-02'); // Wednesday
    });

    it('daysBetween counts calendar days across a DST change', () => {
        expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
        expect(daysBetween('2026-10-31', '2026-11-02')).toBe(2);
    });
});

describe('computeStreak', () => {
    it('no history → status none, full freezes, empty week', () => {
        const r = computeStreak([], TODAY);
        expect(r.current).toBe(0);
        expect(r.status).toBe('none');
        expect(r.daysSinceLastStudy).toBeNull();
        expect(r.weekStudiedCount).toBe(0);
        expect(r.weekDays.map(w => w.status)).toEqual(['missed', 'missed', 'missed', 'missed', 'missed', 'missed', 'today']);
    });

    it('counts consecutive days including today', () => {
        const r = computeStreak(range(-4, 0), TODAY);
        expect(r.current).toBe(5);
        expect(r.status).toBe('done_today');
        expect(r.freezesUsedDates).toEqual([]);
    });

    it('today not yet studied keeps the streak pending (never counts today as missed)', () => {
        const r = computeStreak(range(-3, -1), TODAY);
        expect(r.current).toBe(3);
        expect(r.status).toBe('pending');
        expect(r.weekDays[6]).toEqual({ date: TODAY, status: 'today' });
    });

    it('a single missed day is covered by a freeze', () => {
        // Studied -6..-3, missed -2, studied -1 and today.
        const r = computeStreak([...range(-6, -3), d(-1), d(0)], TODAY);
        expect(r.current).toBe(6);
        expect(r.freezesUsedDates).toEqual([d(-2)]);
        expect(r.freezesAvailable).toBe(1);
        expect(r.weekDays.find(w => w.date === d(-2))?.status).toBe('frozen');
    });

    it('two missed days use both freezes; a third breaks the streak', () => {
        const kept = computeStreak([...range(-6, -3), d(0)], TODAY); // missed -2, -1
        expect(kept.current).toBe(5);
        expect(kept.freezesUsedDates).toEqual([d(-2), d(-1)]);
        expect(kept.freezesAvailable).toBe(0);

        const broken = computeStreak([...range(-7, -4), d(0)], TODAY); // missed -3, -2, -1
        expect(broken.current).toBe(1);
        expect(broken.freezesUsedDates).toEqual([]);
        expect(broken.status).toBe('done_today');
    });

    it('broken streak with no study today → restart (never a lost-streak state)', () => {
        const r = computeStreak(range(-10, -5), TODAY); // last studied 5 days ago
        expect(r.current).toBe(0);
        expect(r.status).toBe('restart');
        expect(r.daysSinceLastStudy).toBe(5);
    });

    it('a break after freezes were spent → restart, not a lost streak', () => {
        const r = computeStreak([d(-10), d(-9), ...range(-6, -2)], TODAY);
        expect(r.status).toBe('restart');
        expect(r.current).toBe(0);
        expect(r.freezesAvailable).toBe(0);
        expect(r.daysSinceLastStudy).toBe(2);
    });

    it('freezes covering up to yesterday keep a pending streak alive', () => {
        const r = computeStreak(range(-5, -3), TODAY); // missed -2, -1; today open
        expect(r.current).toBe(3);
        expect(r.status).toBe('pending');
        expect(r.freezesUsedDates).toEqual([d(-2), d(-1)]);
        expect(r.freezesAvailable).toBe(0);
    });

    it('earns a freeze back after 7 consecutive studied days, capped at 2', () => {
        // Burn both freezes early, then study 7 straight days.
        const dates = [...range(-20, -18), ...range(-15, -9)]; // missed -17, -16 → both used
        const afterSeven = computeStreak(dates, d(-8));
        expect(afterSeven.freezesUsedDates).toEqual([d(-17), d(-16)]);
        expect(afterSeven.freezesAvailable).toBe(1);

        // 14 straight days → back to 2, never more.
        const long = computeStreak([...range(-20, -18), ...range(-15, 0)], TODAY);
        expect(long.freezesAvailable).toBe(2);
        const veryLong = computeStreak(range(-60, 0), TODAY);
        expect(veryLong.freezesAvailable).toBe(2);
    });

    it('a missed day resets the earn counter', () => {
        // 6 days, miss (freeze), 6 days → no 7-run yet, so the used freeze isn't earned back.
        const r = computeStreak([...range(-12, -7), ...range(-5, 0)], TODAY);
        expect(r.freezesUsedDates).toEqual([d(-6)]);
        expect(r.freezesAvailable).toBe(1);
    });

    it('initialFreezes: 0 means a new user must earn freezes first', () => {
        const r = computeStreak([d(-2), d(0)], TODAY, { initialFreezes: 0 });
        expect(r.current).toBe(1);
        expect(r.freezesUsedDates).toEqual([]);
    });

    it('week strip: studied / frozen / missed / today / future', () => {
        // Wednesday as "today": Mon studied, Tue missed (covered), Wed today, Thu–Sun future.
        const wed = '2026-11-25';
        const r = computeStreak(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'], wed);
        expect(r.weekDays.map(w => w.status)).toEqual(['studied', 'frozen', 'today', 'future', 'future', 'future', 'future']);
        expect(r.weekStudiedCount).toBe(1);
    });

    it('ignores duplicates and dates after today', () => {
        const r = computeStreak([d(0), d(0), d(-1), d(3)], TODAY);
        expect(r.current).toBe(2);
    });
});
