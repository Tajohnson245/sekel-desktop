/**
 * Question-bank statistics (SEKEL-172): accuracy over time, by system and by
 * deck, how much of the bank has been seen, and a readiness hint.
 *
 * Readiness uses practice attempts only (tutor + exam). Pretest guesses are
 * meant to be wrong-ish and would understate it. Heavy exam-prep users aim
 * for a practice accuracy around 85–90% before sitting the real exam (a
 * common rule of thumb in AWS / USMLE prep communities, not a guarantee), so
 * the hint names 85% as a target, never as a prediction.
 *
 * Pure, unit-tested in __tests__/questionStats.test.ts.
 */

import { localDateKey } from './localDate';

export interface AttemptRow {
    questionId: string;
    correct: boolean;
    mode: 'tutor' | 'exam' | 'pretest';
    createdAt: string;
    deckId: string | null;
    deckName: string | null;
    systemKey: string | null;
    systemLabel: string | null;
}

/** A common practice-test target, framed as such. */
export const READINESS_TARGET_PCT = 85;
/** Practice attempts considered for readiness (most recent). */
export const READINESS_WINDOW = 100;
/** Fewer practice attempts than this: not enough to say anything. */
export const READINESS_MIN_ATTEMPTS = 20;

export interface AccuracyPoint {
    date: string;
    attempts: number;
    correct: number;
    /** Whole percent. */
    accuracy: number;
}

export interface GroupAccuracy {
    key: string;
    label: string;
    attempts: number;
    correct: number;
    accuracy: number;
}

export type ReadinessLevel = 'not_enough' | 'below_target' | 'at_target';

export interface Readiness {
    level: ReadinessLevel;
    /** Accuracy over the most recent practice attempts (null when not enough). */
    accuracy: number | null;
    /** Practice attempts it is based on. */
    attempts: number;
    target: number;
}

export interface QuestionStatsSummary {
    attempts: number;
    correct: number;
    accuracy: number | null;
    byDay: AccuracyPoint[];
    bySystem: GroupAccuracy[];
    byDeck: GroupAccuracy[];
    /** Share of active questions attempted at least once (whole percent; null with an empty bank). */
    seenPct: number | null;
    readiness: Readiness;
}

const pct = (correct: number, total: number) => (total > 0 ? Math.round((correct / total) * 100) : 0);

function group(rows: AttemptRow[], keyOf: (r: AttemptRow) => { key: string; label: string } | null): GroupAccuracy[] {
    const m = new Map<string, GroupAccuracy>();
    for (const r of rows) {
        const k = keyOf(r);
        if (!k) continue;
        const g = m.get(k.key) ?? { key: k.key, label: k.label, attempts: 0, correct: 0, accuracy: 0 };
        g.attempts++;
        if (r.correct) g.correct++;
        m.set(k.key, g);
    }
    return [...m.values()]
        .map((g) => ({ ...g, accuracy: pct(g.correct, g.attempts) }))
        .sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts);
}

/** Readiness from attempts in chronological order. */
export function readinessFrom(rows: AttemptRow[]): Readiness {
    const practice = rows.filter((r) => r.mode !== 'pretest').slice(-READINESS_WINDOW);
    if (practice.length < READINESS_MIN_ATTEMPTS) {
        return { level: 'not_enough', accuracy: null, attempts: practice.length, target: READINESS_TARGET_PCT };
    }
    const accuracy = pct(practice.filter((r) => r.correct).length, practice.length);
    return {
        level: accuracy >= READINESS_TARGET_PCT ? 'at_target' : 'below_target',
        accuracy,
        attempts: practice.length,
        target: READINESS_TARGET_PCT,
    };
}

/**
 * Summarizes attempts (chronological) plus the bank size. Days are local
 * calendar days.
 */
export function summarizeQuestionStats(rows: AttemptRow[], bank: { active: number; seen: number }): QuestionStatsSummary {
    const days = new Map<string, AccuracyPoint>();
    for (const r of rows) {
        const key = localDateKey(new Date(r.createdAt));
        const d = days.get(key) ?? { date: key, attempts: 0, correct: 0, accuracy: 0 };
        d.attempts++;
        if (r.correct) d.correct++;
        days.set(key, d);
    }
    const correct = rows.filter((r) => r.correct).length;
    return {
        attempts: rows.length,
        correct,
        accuracy: rows.length > 0 ? pct(correct, rows.length) : null,
        byDay: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ ...d, accuracy: pct(d.correct, d.attempts) })),
        bySystem: group(rows, (r) => (r.systemKey ? { key: r.systemKey, label: r.systemLabel ?? r.systemKey } : null)),
        byDeck: group(rows, (r) => (r.deckId ? { key: r.deckId, label: r.deckName ?? '' } : null)),
        seenPct: bank.active > 0 ? Math.round((Math.min(bank.seen, bank.active) / bank.active) * 100) : null,
        readiness: readinessFrom(rows),
    };
}
