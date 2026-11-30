/**
 * The question-block engine (SEKEL-172): a pure reducer for one block of
 * multiple-choice questions in one of three modes.
 *
 *   tutor    answer → immediate feedback (correct / incorrect, explanation,
 *            per-option rationale) → next. Testing with corrective feedback
 *            is what makes multiple-choice practice teach (Butler & Roediger
 *            2008) instead of planting the lures.
 *   exam     timed block (seconds per question × count); answers can be
 *            changed and questions revisited, but nothing is marked until
 *            the block ends (Finish or time up); then a review screen.
 *   pretest  like tutor, on unseen questions, framed as "guess first":
 *            attempting questions before studying improves later learning
 *            even when the guesses are wrong (prequestion meta-analysis,
 *            g ≈ 0.5). Pretest attempts don't count towards readiness.
 *
 * Time on each question is accumulated while it is on screen and being
 * answered (reading feedback isn't counted).
 *
 * Pure: the component dispatches actions with `now` and persists attempts.
 * Unit-tested in __tests__/questionSession.test.ts.
 */

import type { Question, QuestionMode } from '@sekel/db';

export type { QuestionMode };

/** A common pace for timed blocks (UWorld / NBME practice: ~90 s per item). */
export const DEFAULT_SECONDS_PER_QUESTION = 90;
export const MIN_SECONDS_PER_QUESTION = 20;
export const MAX_SECONDS_PER_QUESTION = 600;

export interface SessionItem {
    question: Question;
    chosen: number | null;
    /** Answer confirmed (tutor / pretest: feedback shown; exam: moved on with an answer). */
    submitted: boolean;
    timeMs: number;
    flagged: boolean;
}

export type SessionPhase = 'answering' | 'feedback' | 'done';

export interface SessionState {
    mode: QuestionMode;
    blockId: string;
    items: SessionItem[];
    index: number;
    phase: SessionPhase;
    startedAt: number;
    endedAt: number | null;
    /** Exam mode: when the block's time runs out. Null in the untimed modes. */
    deadline: number | null;
    /** When the current question came on screen (or answering resumed). */
    shownAt: number;
}

export type SessionAction =
    | { type: 'select'; choice: number }
    | { type: 'submit'; now: number }
    | { type: 'next'; now: number }
    | { type: 'prev'; now: number }
    | { type: 'goto'; index: number; now: number }
    | { type: 'toggleFlag' }
    | { type: 'tick'; now: number }
    | { type: 'finish'; now: number };

export function clampSecondsPerQuestion(s: number): number {
    if (!Number.isFinite(s)) return DEFAULT_SECONDS_PER_QUESTION;
    return Math.max(MIN_SECONDS_PER_QUESTION, Math.min(MAX_SECONDS_PER_QUESTION, Math.round(s)));
}

export function createSession(
    questions: Question[],
    mode: QuestionMode,
    now: number,
    opts: { blockId: string; secondsPerQuestion?: number },
): SessionState {
    const perQ = clampSecondsPerQuestion(opts.secondsPerQuestion ?? DEFAULT_SECONDS_PER_QUESTION);
    return {
        mode,
        blockId: opts.blockId,
        items: questions.map((q) => ({ question: q, chosen: null, submitted: false, timeMs: 0, flagged: q.flagged })),
        index: 0,
        phase: questions.length === 0 ? 'done' : 'answering',
        startedAt: now,
        endedAt: questions.length === 0 ? now : null,
        deadline: mode === 'exam' ? now + perQ * 1000 * questions.length : null,
        shownAt: now,
    };
}

function withItem(state: SessionState, i: number, patch: Partial<SessionItem>): SessionItem[] {
    return state.items.map((it, k) => (k === i ? { ...it, ...patch } : it));
}

/** Adds the time since `shownAt` to the current question, if it is being answered. */
function banked(state: SessionState, now: number): SessionItem[] {
    if (state.phase !== 'answering') return state.items;
    const dt = Math.max(0, now - state.shownAt);
    const cur = state.items[state.index];
    return withItem(state, state.index, { timeMs: cur.timeMs + dt });
}

function finish(state: SessionState, now: number): SessionState {
    if (state.phase === 'done') return state;
    const end = state.deadline !== null ? Math.min(now, state.deadline) : now;
    return { ...state, items: banked(state, end), phase: 'done', endedAt: end, shownAt: end };
}

function moveTo(state: SessionState, index: number, now: number): SessionState {
    const i = Math.max(0, Math.min(state.items.length - 1, index));
    return { ...state, items: banked(state, now), index: i, phase: 'answering', shownAt: now };
}

export function reduceSession(state: SessionState, action: SessionAction): SessionState {
    if (state.phase === 'done') return state;
    const item = state.items[state.index];
    // Time up: the block ends whatever was asked.
    if ('now' in action && state.deadline !== null && action.now >= state.deadline) return finish(state, action.now);

    switch (action.type) {
        case 'select': {
            if (state.phase !== 'answering') return state;
            if (state.mode !== 'exam' && item.submitted) return state;
            if (!Number.isInteger(action.choice) || action.choice < 0 || action.choice >= item.question.choices.length) return state;
            return { ...state, items: withItem(state, state.index, { chosen: action.choice }) };
        }
        case 'submit': {
            if (state.phase !== 'answering' || item.chosen === null) return state;
            const items = banked(state, action.now).map((it, k) => (k === state.index ? { ...it, submitted: true } : it));
            if (state.mode === 'exam') {
                // Confirm and move on; the last question stays put until Finish.
                const next = Math.min(state.index + 1, state.items.length - 1);
                return { ...state, items, index: next, shownAt: action.now };
            }
            return { ...state, items, phase: 'feedback', shownAt: action.now };
        }
        case 'next': {
            if (state.mode === 'exam') {
                if (state.index >= state.items.length - 1) return state;
                return moveTo(state, state.index + 1, action.now);
            }
            if (state.phase !== 'feedback') return state;
            if (state.index >= state.items.length - 1) return finish(state, action.now);
            return { ...state, index: state.index + 1, phase: 'answering', shownAt: action.now };
        }
        case 'prev': {
            if (state.mode !== 'exam' || state.index === 0) return state;
            return moveTo(state, state.index - 1, action.now);
        }
        case 'goto': {
            if (state.mode !== 'exam') return state;
            return moveTo(state, action.index, action.now);
        }
        case 'toggleFlag':
            return { ...state, items: withItem(state, state.index, { flagged: !item.flagged }) };
        case 'tick':
            return state;
        case 'finish':
            return finish(state, action.now);
    }
}

export function isCorrect(item: SessionItem): boolean {
    return item.chosen !== null && item.chosen === item.question.correct_index;
}

/**
 * Whether right / wrong may be shown for item `i`: in tutor and pretest once
 * it is answered; in exam mode only after the block has ended.
 */
export function feedbackVisible(state: SessionState, i: number): boolean {
    const it = state.items[i];
    if (!it) return false;
    if (state.mode === 'exam') return state.phase === 'done';
    return it.submitted;
}

export function remainingMs(state: SessionState, now: number): number | null {
    if (state.deadline === null) return null;
    return Math.max(0, state.deadline - (state.endedAt ?? now));
}

/**
 * The items that count in the results: every item of an exam block (an
 * unanswered one is wrong), only the answered ones in tutor / pretest.
 */
export function scoredItems(state: SessionState): SessionItem[] {
    return state.mode === 'exam' ? state.items : state.items.filter((it) => it.submitted);
}

export interface BreakdownRow {
    key: string;
    label: string;
    total: number;
    correct: number;
}

export interface SessionSummary {
    total: number;
    answered: number;
    correct: number;
    /** Whole percent, null when nothing was scored. */
    scorePct: number | null;
    totalMs: number;
    avgMs: number | null;
    byDeck: BreakdownRow[];
    bySystem: BreakdownRow[];
}

function breakdown(items: SessionItem[], keyOf: (it: SessionItem) => { key: string; label: string } | null): BreakdownRow[] {
    const m = new Map<string, BreakdownRow>();
    for (const it of items) {
        const k = keyOf(it);
        if (!k) continue;
        const row = m.get(k.key) ?? { key: k.key, label: k.label, total: 0, correct: 0 };
        row.total++;
        if (isCorrect(it)) row.correct++;
        m.set(k.key, row);
    }
    return [...m.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
}

export function summarizeSession(
    state: SessionState,
    labels: { deck: (id: string) => string; system: (key: string) => string } = { deck: (id) => id, system: (k) => k },
): SessionSummary {
    const items = scoredItems(state);
    const correct = items.filter(isCorrect).length;
    const totalMs = items.reduce((s, it) => s + it.timeMs, 0);
    return {
        total: items.length,
        answered: items.filter((it) => it.chosen !== null).length,
        correct,
        scorePct: items.length > 0 ? Math.round((correct / items.length) * 100) : null,
        totalMs,
        avgMs: items.length > 0 ? Math.round(totalMs / items.length) : null,
        byDeck: breakdown(items, (it) => (it.question.deck_id ? { key: it.question.deck_id, label: labels.deck(it.question.deck_id) } : null)),
        bySystem: breakdown(items, (it) => (it.question.system_key ? { key: it.question.system_key, label: labels.system(it.question.system_key) } : null)),
    };
}

export interface AttemptToRecord {
    question_id: string;
    chosen_index: number | null;
    mode: QuestionMode;
    time_ms: number;
    block_id: string;
}

export function attemptFor(state: SessionState, i: number): AttemptToRecord {
    const it = state.items[i];
    return {
        question_id: it.question.id,
        chosen_index: it.chosen,
        mode: state.mode,
        time_ms: it.timeMs,
        block_id: state.blockId,
    };
}

/**
 * Attempts a transition produced, for the component to persist:
 *   tutor / pretest — the item that was just submitted;
 *   exam            — every item, once, when the block ends.
 */
export function newAttempts(prev: SessionState, next: SessionState): AttemptToRecord[] {
    if (next.mode === 'exam') {
        return prev.phase !== 'done' && next.phase === 'done' ? next.items.map((_, i) => attemptFor(next, i)) : [];
    }
    const out: AttemptToRecord[] = [];
    next.items.forEach((it, i) => {
        if (it.submitted && !prev.items[i].submitted) out.push(attemptFor(next, i));
    });
    return out;
}

/** Items flagged in this block whose flag differs from the stored question. */
export function changedFlags(state: SessionState): Array<{ id: string; flagged: boolean }> {
    return state.items
        .filter((it) => it.flagged !== it.question.flagged)
        .map((it) => ({ id: it.question.id, flagged: it.flagged }));
}

/** Choice label for a 0-based index: A, B, C… */
export function choiceLetter(i: number): string {
    return String.fromCharCode(65 + i);
}

/** Keyboard → choice index: 1–5 or A–E (either case); null for other keys. */
export function choiceFromKey(key: string, choiceCount: number): number | null {
    let i = -1;
    if (/^[1-9]$/.test(key)) i = Number(key) - 1;
    else if (/^[a-e]$/i.test(key)) i = key.toUpperCase().charCodeAt(0) - 65;
    return i >= 0 && i < choiceCount ? i : null;
}

export function formatDuration(ms: number): string {
    const s = Math.max(0, Math.round(ms / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
}
