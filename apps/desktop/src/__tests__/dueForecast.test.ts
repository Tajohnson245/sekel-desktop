import { describe, it, expect } from 'vitest';
import { bucketDueForecast, projectExamCoverage } from '../lib/dueForecast';

// SEKEL-163: backlog-honest forecast bucketing.

const now = new Date(2026, 10, 29, 15, 0); // 29 Nov 2026, 15:00 local
const local = (d: number, h = 9, monthIndex = 10) => new Date(2026, monthIndex, d, h).toISOString();

describe('bucketDueForecast', () => {
    it('has one bucket per local day starting today', () => {
        const f = bucketDueForecast([], now, 30);
        expect(f).toHaveLength(30);
        expect(f[0].date).toBe('2026-11-29');
        expect(f[1].date).toBe('2026-11-30');
        expect(f[2].date).toBe('2026-12-01');
    });

    it('puts overdue cards on today as their own segment', () => {
        const f = bucketDueForecast([
            { due: local(20) },          // 9 days overdue
            { due: local(28, 23) },      // yesterday
            { due: local(29, 8) },       // earlier today: due today, not overdue
            { due: local(29, 22) },      // later today
            { due: local(30) },          // tomorrow
        ], now, 30);
        expect(f[0]).toEqual({ date: '2026-11-29', overdue: 2, due: 2 });
        expect(f[1].due).toBe(1);
    });

    it('leaves out cards due after the window', () => {
        const f = bucketDueForecast([{ due: local(29, 9, 11) }], now, 30); // 29 Dec: day 31
        expect(f.reduce((s, d) => s + d.due + d.overdue, 0)).toBe(0);
    });

    it('counts a buried card on the day it comes back, not its due day', () => {
        const f = bucketDueForecast([
            { due: local(25), buried_until: local(30, 4) },   // overdue but buried until tomorrow
            { due: local(29, 10), buried_until: local(27) },  // stale bury: ignored
        ], now, 30);
        expect(f[0]).toEqual({ date: '2026-11-29', overdue: 0, due: 1 });
        expect(f[1].due).toBe(1);
    });

    it('ignores unparseable dates', () => {
        expect(bucketDueForecast([{ due: 'nope' }], now, 3).every((d) => d.due === 0 && d.overdue === 0)).toBe(true);
    });
});

describe('projectExamCoverage', () => {
    it('is on track when the unseen pool fits in the days left', () => {
        expect(projectExamCoverage({ unseen: 300, newPerDay: 20, daysLeft: 15 }))
            .toEqual({ coveragePct: 100, onTrack: true, daysNeeded: 15 });
    });
    it('projects partial coverage otherwise', () => {
        expect(projectExamCoverage({ unseen: 1000, newPerDay: 20, daysLeft: 10 }))
            .toEqual({ coveragePct: 20, onTrack: false, daysNeeded: 50 });
    });
    it('handles nothing unseen and a zero pace', () => {
        expect(projectExamCoverage({ unseen: 0, newPerDay: 0, daysLeft: 5 }).onTrack).toBe(true);
        expect(projectExamCoverage({ unseen: 10, newPerDay: 0, daysLeft: 5 }))
            .toEqual({ coveragePct: 0, onTrack: false, daysNeeded: null });
    });
});
