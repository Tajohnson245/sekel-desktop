import { describe, it, expect } from 'vitest';
import {
    IDLE_CUTOFF_MS, activeMinutes, clampGoal, createActiveClock, formatCountdown, goalFromQueue, goalProgress,
    isBreakDue, normalizeBreakInterval, noteInput, pauseClock, resumeClock, tickClock, DEFAULT_BREAK_INTERVAL,
} from '../lib/focusSession';
import type { RatingLogEntry } from '../lib/sessionRecap';

// SEKEL-167: the focus-session wrapper's pure parts.

const MIN = 60_000;

/** Simulates steady study: an input every `stepMs` for `totalMs`. */
function studyFor(start: number, totalMs: number, stepMs = 10_000) {
    let c = createActiveClock(start);
    let now = start;
    while (now < start + totalMs) {
        now += stepMs;
        c = noteInput(c, now);
    }
    return { clock: c, now };
}

describe('active study clock', () => {
    it('counts time while the user keeps interacting', () => {
        const { clock, now } = studyFor(0, 10 * MIN);
        expect(tickClock(clock, now).activeMs).toBe(10 * MIN);
    });

    it('stops counting a minute after the last input (idle is not study time)', () => {
        const { clock, now } = studyFor(0, 5 * MIN);
        // Walks away for 20 minutes.
        const later = tickClock(clock, now + 20 * MIN);
        expect(later.activeMs).toBe(5 * MIN + IDLE_CUTOFF_MS);
        // Comes back: counting resumes from the new input, the gap stays excluded.
        const back = tickClock(noteInput(later, now + 20 * MIN), now + 21 * MIN);
        expect(back.activeMs).toBe(5 * MIN + IDLE_CUTOFF_MS + MIN);
    });

    it('credits the same idle-capped time however rarely it is ticked', () => {
        const c0 = createActiveClock(0);
        // Input at 0 and 30 s, then nothing until 10 minutes.
        const c1 = noteInput(c0, 30_000);
        const once = tickClock(c1, 10 * MIN);
        let many = c1;
        for (let t = 31_000; t <= 10 * MIN; t += 1000) many = tickClock(many, t);
        expect(once.activeMs).toBe(30_000 + IDLE_CUTOFF_MS);
        expect(many.activeMs).toBe(once.activeMs);
    });

    it('pauses during a break and resumes on return', () => {
        const { clock, now } = studyFor(0, 10 * MIN);
        const paused = pauseClock(clock, now);
        const during = tickClock(noteInput(paused, now + 2 * MIN), now + 5 * MIN);
        expect(during.activeMs).toBe(10 * MIN);
        const resumed = resumeClock(during, now + 5 * MIN);
        expect(tickClock(resumed, now + 5 * MIN + 30_000).activeMs).toBe(10 * MIN + 30_000);
    });
});

describe('break nudge', () => {
    it('is due once the interval of active time has passed since the last break', () => {
        expect(isBreakDue({ activeMs: 24 * MIN, sinceActiveMs: 0, intervalMinutes: 25 })).toBe(false);
        expect(isBreakDue({ activeMs: 25 * MIN, sinceActiveMs: 0, intervalMinutes: 25 })).toBe(true);
        // "Keep going" / a finished break restarts the interval.
        expect(isBreakDue({ activeMs: 40 * MIN, sinceActiveMs: 25 * MIN, intervalMinutes: 25 })).toBe(false);
        expect(isBreakDue({ activeMs: 50 * MIN, sinceActiveMs: 25 * MIN, intervalMinutes: 25 })).toBe(true);
    });

    it('never fires when switched off', () => {
        expect(isBreakDue({ activeMs: 600 * MIN, sinceActiveMs: 0, intervalMinutes: 0 })).toBe(false);
    });

    it('an hour of mostly idle wall-clock time is not 25 minutes of study', () => {
        // 10 minutes of study, 50 minutes away from the keyboard.
        const { clock, now } = studyFor(0, 10 * MIN);
        const active = tickClock(clock, now + 50 * MIN).activeMs;
        expect(isBreakDue({ activeMs: active, sinceActiveMs: 0, intervalMinutes: 25 })).toBe(false);
        expect(activeMinutes(active)).toBe(11);
    });

    it('normalizes the setting to a known choice, defaulting to 25', () => {
        expect(DEFAULT_BREAK_INTERVAL).toBe(25);
        expect(normalizeBreakInterval('45')).toBe(45);
        expect(normalizeBreakInterval(0)).toBe(0);
        expect(normalizeBreakInterval(17)).toBe(25);
        expect(normalizeBreakInterval(undefined)).toBe(25);
    });

    it('formats the countdown', () => {
        expect(formatCountdown(5 * MIN)).toBe('5:00');
        expect(formatCountdown(65_000)).toBe('1:05');
        expect(formatCountdown(400)).toBe('0:01');
        expect(formatCountdown(-5)).toBe('0:00');
    });
});

describe('session goal', () => {
    const entry = (cardId: string, wasNew: boolean, practice = false): RatingLogEntry => ({
        cardId, deckId: 'd', rating: 'good', durationMs: 1000, practice, wasNew,
    });

    it('defaults to the queue: learning and review cards are reviews, unseen cards are new', () => {
        expect(goalFromQueue([
            { state: 'review' }, { state: 'learning' }, { state: 'relearning' }, { state: 'new' }, { state: 'new' },
        ])).toEqual({ reviews: 3, newCards: 2 });
    });

    it('clamps an edited goal to what the queue can serve', () => {
        expect(clampGoal({ reviews: 50, newCards: -2 }, { reviews: 12, newCards: 5 })).toEqual({ reviews: 12, newCards: 0 });
        expect(clampGoal({ reviews: Number.NaN, newCards: 3.7 }, { reviews: 12, newCards: 5 })).toEqual({ reviews: 0, newCards: 3 });
    });

    it('counts each part up to its own target', () => {
        const goal = { reviews: 2, newCards: 1 };
        const p1 = goalProgress(goal, [entry('a', false), entry('b', false), entry('c', false)]);
        // Extra reviews don't make up for the new card.
        expect(p1).toMatchObject({ reviewsDone: 3, newDone: 0, done: 2, total: 3, met: false });
        expect(p1.fraction).toBeCloseTo(2 / 3);
        const p2 = goalProgress(goal, [entry('a', false), entry('b', false), entry('n', true)]);
        expect(p2).toMatchObject({ done: 3, total: 3, fraction: 1, met: true });
    });

    it('ignores practice grades and follows Undo (the log shrinks)', () => {
        const goal = { reviews: 1, newCards: 0 };
        expect(goalProgress(goal, [entry('a', false, true)]).met).toBe(false);
        const log = [entry('a', false)];
        expect(goalProgress(goal, log).met).toBe(true);
        expect(goalProgress(goal, log.slice(0, -1)).met).toBe(false);
    });

    it('an empty goal is never met', () => {
        expect(goalProgress({ reviews: 0, newCards: 0 }, [entry('a', false)])).toMatchObject({ met: false, fraction: 0 });
    });
});
