import { describe, it, expect } from 'vitest';
import type { Question } from '@sekel/db';
import {
    answerInStem, answerNotInSource, assessQuestions, hasAllNoneOption, hasDuplicateOptions, hasLengthCue,
} from '../lib/questionQuality';
import {
    changedFlags, choiceFromKey, createSession, feedbackVisible, formatDuration, newAttempts, reduceSession,
    remainingMs, summarizeSession, type SessionAction, type SessionState,
} from '../lib/questionSession';
import { readinessFrom, summarizeQuestionStats, type AttemptRow } from '../lib/questionStats';
import { firstSentence, generatedToInserts, questionToCardDraft } from '../lib/questionDrafts';
import { chunkStarts } from '../lib/sourceLink';

// SEKEL-172: question-bank logic — review flags, the block engine for each
// mode, statistics / readiness, and miss → card.

function question(over: Partial<Question> = {}): Question {
    return {
        id: over.id ?? 'q1', user_id: 'u', deck_id: 'd1', status: 'active',
        stem: 'Which islet cells secrete insulin?',
        choices: ['Alpha cells', 'Beta cells', 'Delta cells', 'PP cells'],
        correct_index: 1,
        explanation: 'Insulin comes from beta cells. They sense glucose.',
        rationales: ['Glucagon.', 'Insulin, released when glucose rises.', 'Somatostatin.', 'Pancreatic polypeptide.'],
        difficulty: 'easy', concept: 'Insulin-secreting islet cells', exam_key: 'ex', system_key: 'endo', tags: [],
        flagged: false, source_doc_name: null, source_ref: null, source_excerpt: null,
        created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z',
        ...over,
    };
}

// ── Flags ────────────────────────────────────────────────────────────────────

describe('question review flags', () => {
    it('flags all / none of the above in any supported phrasing', () => {
        expect(hasAllNoneOption({ choices: ['a', 'b', 'All of the above'] })).toBe(true);
        expect(hasAllNoneOption({ choices: ['a', 'None of these', 'c'] })).toBe(true);
        expect(hasAllNoneOption({ choices: ['a', 'Both A and B', 'c'] })).toBe(true);
        expect(hasAllNoneOption({ choices: ['Ninguna de las anteriores', 'b'] })).toBe(true);
        expect(hasAllNoneOption({ choices: ['以上都是', 'b'] })).toBe(true);
        expect(hasAllNoneOption({ choices: ['Above the diaphragm', 'All cells'] })).toBe(false);
    });

    it('flags options that are the same answer, not merely related ones', () => {
        expect(hasDuplicateOptions({ choices: ['Beta cells', 'beta cells.', 'x', 'y'] })).toBe(true);
        expect(hasDuplicateOptions({ choices: ['Loop of Henle', 'The loop of Henle', 'x', 'y'] })).toBe(true);
        expect(hasDuplicateOptions({ choices: ['Insulin', 'Insulin resistance', 'Glucagon', 'Leptin'] })).toBe(false);
        // Swapped terms are a fair distractor, not a duplicate (seen in a real generation run).
        expect(hasDuplicateOptions({ choices: ['It stimulates insulin secretion and inhibits glucagon', 'It stimulates glucagon secretion and inhibits insulin', 'x', 'y'] })).toBe(false);
    });

    it('flags an answer given away by the stem, and a conspicuously long correct option', () => {
        expect(answerInStem({ stem: 'Beta cells secrete which hormone? Beta cells', choices: ['Beta cells', 'b'], correct_index: 0 })).toBe(true);
        expect(answerInStem(question())).toBe(false);
        expect(hasLengthCue({ choices: ['Yes', 'No', 'Because the proximal tubule reabsorbs most filtered sodium', 'Maybe'], correct_index: 2 })).toBe(true);
        expect(hasLengthCue(question())).toBe(false);
    });

    it('flags an answer the source excerpt does not support, only for document questions', () => {
        expect(answerNotInSource(question({ source_doc_name: 'doc.md', source_excerpt: 'Glucagon is made by the alpha population of the islets.' }))).toBe(true);
        expect(answerNotInSource(question({ source_doc_name: 'doc.md', source_excerpt: 'Beta cells secrete insulin.' }))).toBe(false);
        expect(answerNotInSource(question())).toBe(false);
    });

    it('marks only the later of two near-identical drafts, and bank duplicates', () => {
        const flags = assessQuestions([
            question({ id: 'a' }),
            question({ id: 'b', stem: 'Which islet cells secrete insulin ?' }),
            question({ id: 'c', stem: 'Name the cells that make glucagon', choices: ['A', 'B', 'None of the above', 'D'], correct_index: 0 }),
        ], ['Name the cells that make glucagon']);
        expect(flags.get('a')).toEqual([]);
        expect(flags.get('b')).toEqual([{ kind: 'duplicate', against: 'draft' }]);
        expect(flags.get('c')!.map((f) => f.kind)).toEqual(['all_none_above', 'duplicate']);
        expect(flags.get('c')![1]).toEqual({ kind: 'duplicate', against: 'bank' });
    });
});

// ── Block engine ─────────────────────────────────────────────────────────────

const three = [question({ id: 'q1' }), question({ id: 'q2', deck_id: 'd2', system_key: 'renal' }), question({ id: 'q3' })];

function run(state: SessionState, actions: SessionAction[]): { state: SessionState; attempts: ReturnType<typeof newAttempts> } {
    const attempts: ReturnType<typeof newAttempts> = [];
    let s = state;
    for (const a of actions) {
        const next = reduceSession(s, a);
        attempts.push(...newAttempts(s, next));
        s = next;
    }
    return { state: s, attempts };
}

describe('tutor mode', () => {
    it('shows feedback right after each answer, records it, and counts only answered questions', () => {
        const s0 = createSession(three, 'tutor', 0, { blockId: 'b' });
        expect(s0.deadline).toBeNull();
        const r1 = run(s0, [{ type: 'select', choice: 0 }, { type: 'submit', now: 5000 }]);
        expect(r1.state.phase).toBe('feedback');
        expect(feedbackVisible(r1.state, 0)).toBe(true);
        expect(r1.attempts).toEqual([{ question_id: 'q1', chosen_index: 0, mode: 'tutor', time_ms: 5000, block_id: 'b' }]);
        // Can't change the answer after feedback.
        expect(reduceSession(r1.state, { type: 'select', choice: 1 }).items[0].chosen).toBe(0);
        // Reading feedback isn't timed; the next question starts its own clock.
        const r2 = run(r1.state, [{ type: 'next', now: 20_000 }, { type: 'select', choice: 1 }, { type: 'submit', now: 23_000 }]);
        expect(r2.attempts).toEqual([{ question_id: 'q2', chosen_index: 1, mode: 'tutor', time_ms: 3000, block_id: 'b' }]);
        const done = run(r2.state, [{ type: 'finish', now: 24_000 }]).state;
        expect(done.phase).toBe('done');
        const sum = summarizeSession(done, { deck: (id) => id.toUpperCase(), system: (k) => k });
        expect(sum).toMatchObject({ total: 2, answered: 2, correct: 1, scorePct: 50, totalMs: 8000, avgMs: 4000 });
        expect(sum.byDeck).toEqual([{ key: 'd1', label: 'D1', total: 1, correct: 0 }, { key: 'd2', label: 'D2', total: 1, correct: 1 }]);
    });

    it('needs an answer before submit and ends after the last question', () => {
        const s0 = createSession([question()], 'tutor', 0, { blockId: 'b' });
        expect(reduceSession(s0, { type: 'submit', now: 1 })).toBe(s0);
        const r = run(s0, [{ type: 'select', choice: 1 }, { type: 'submit', now: 1000 }, { type: 'next', now: 2000 }]);
        expect(r.state.phase).toBe('done');
        expect(summarizeSession(r.state).scorePct).toBe(100);
    });
});

describe('exam (timed) mode', () => {
    it('never reveals right / wrong before the end, then records every question once', () => {
        const s0 = createSession(three, 'exam', 0, { blockId: 'b', secondsPerQuestion: 60 });
        expect(s0.deadline).toBe(180_000);
        const r = run(s0, [
            { type: 'select', choice: 0 }, { type: 'submit', now: 10_000 }, // q1 wrong, moves on
            { type: 'select', choice: 1 }, { type: 'submit', now: 25_000 }, // q2 right
        ]);
        expect(r.state.phase).toBe('answering');
        expect(r.state.index).toBe(2);
        expect([0, 1, 2].map((i) => feedbackVisible(r.state, i))).toEqual([false, false, false]);
        expect(r.attempts).toEqual([]);
        // Answers can be revisited and changed.
        const back = run(r.state, [{ type: 'goto', index: 0, now: 30_000 }, { type: 'select', choice: 1 }, { type: 'finish', now: 40_000 }]);
        expect(back.state.phase).toBe('done');
        expect(feedbackVisible(back.state, 0)).toBe(true);
        expect(back.attempts.map((a) => [a.question_id, a.chosen_index, a.time_ms])).toEqual([
            ['q1', 1, 20_000], ['q2', 1, 15_000], ['q3', null, 5000],
        ]);
        expect(summarizeSession(back.state)).toMatchObject({ total: 3, answered: 2, correct: 2, scorePct: 67 });
    });

    it('ends the block when time runs out, counting unanswered questions as wrong', () => {
        const s0 = createSession(three, 'exam', 0, { blockId: 'b', secondsPerQuestion: 20 });
        expect(remainingMs(s0, 15_000)).toBe(45_000);
        const r = run(s0, [{ type: 'select', choice: 1 }, { type: 'tick', now: 59_999 }]);
        expect(r.state.phase).toBe('answering');
        const timeUp = run(r.state, [{ type: 'tick', now: 61_000 }]);
        expect(timeUp.state.phase).toBe('done');
        expect(timeUp.state.endedAt).toBe(60_000);
        expect(remainingMs(timeUp.state, 99_999)).toBe(0);
        expect(timeUp.attempts).toHaveLength(3);
        expect(summarizeSession(timeUp.state)).toMatchObject({ total: 3, answered: 1, correct: 1 });
        // Nothing changes after the end.
        expect(reduceSession(timeUp.state, { type: 'select', choice: 0 })).toBe(timeUp.state);
    });

    it('allows previous / goto only in exam mode, and keeps flags', () => {
        const tutor = createSession(three, 'tutor', 0, { blockId: 'b' });
        expect(reduceSession(tutor, { type: 'goto', index: 2, now: 1 })).toBe(tutor);
        const exam = createSession(three, 'exam', 0, { blockId: 'b' });
        const flagged = run(exam, [{ type: 'toggleFlag' }, { type: 'next', now: 1 }, { type: 'prev', now: 2 }]).state;
        expect(flagged.index).toBe(0);
        expect(changedFlags(flagged)).toEqual([{ id: 'q1', flagged: true }]);
    });
});

describe('pretest mode', () => {
    it('gives feedback after each guess like tutor, tagged as pretest', () => {
        const s0 = createSession(three, 'pretest', 0, { blockId: 'p' });
        const r = run(s0, [{ type: 'select', choice: 3 }, { type: 'submit', now: 2000 }]);
        expect(feedbackVisible(r.state, 0)).toBe(true);
        expect(r.attempts[0]).toMatchObject({ mode: 'pretest', chosen_index: 3 });
    });
});

describe('keys and formatting', () => {
    it('maps 1–5 and A–E to choices within range', () => {
        expect(choiceFromKey('1', 4)).toBe(0);
        expect(choiceFromKey('c', 4)).toBe(2);
        expect(choiceFromKey('E', 5)).toBe(4);
        expect(choiceFromKey('5', 4)).toBeNull();
        expect(choiceFromKey('n', 4)).toBeNull();
        expect(formatDuration(65_400)).toBe('1:05');
    });
});

// ── Stats ────────────────────────────────────────────────────────────────────

const row = (correct: boolean, mode: AttemptRow['mode'] = 'tutor', day = 1, system: string | null = 'endo'): AttemptRow => ({
    questionId: 'q', correct, mode, createdAt: new Date(2026, 10, day, 12).toISOString(),
    deckId: 'd1', deckName: 'Deck', systemKey: system, systemLabel: system ? `${system} label` : null,
});

describe('question stats', () => {
    it('summarizes accuracy per local day, by system / deck, and the share of the bank seen', () => {
        const rows = [row(true, 'tutor', 1), row(false, 'tutor', 1, 'renal'), row(true, 'exam', 2), row(false, 'pretest', 2)];
        const s = summarizeQuestionStats(rows, { active: 10, seen: 3 });
        expect(s).toMatchObject({ attempts: 4, correct: 2, accuracy: 50, seenPct: 30 });
        expect(s.byDay.map((d) => [d.date, d.attempts, d.accuracy])).toEqual([['2026-11-01', 2, 50], ['2026-11-02', 2, 50]]);
        expect(s.bySystem.map((g) => [g.key, g.label, g.accuracy])).toEqual([['renal', 'renal label', 0], ['endo', 'endo label', 67]]);
        expect(summarizeQuestionStats([], { active: 0, seen: 0 })).toMatchObject({ accuracy: null, seenPct: null });
    });

    it('gives a readiness read from practice attempts only, against an 85% target', () => {
        expect(readinessFrom(Array.from({ length: 19 }, () => row(true)))).toMatchObject({ level: 'not_enough', accuracy: null, attempts: 19 });
        const below = [...Array.from({ length: 78 }, () => row(true)), ...Array.from({ length: 22 }, () => row(false))];
        expect(readinessFrom(below)).toMatchObject({ level: 'below_target', accuracy: 78, target: 85 });
        // Pretest guesses don't drag readiness down.
        const at = [...Array.from({ length: 30 }, () => row(true)), ...Array.from({ length: 30 }, () => row(false, 'pretest'))];
        expect(readinessFrom(at)).toMatchObject({ level: 'at_target', accuracy: 100, attempts: 30 });
    });
});

// ── Miss → card and drafts ───────────────────────────────────────────────────

describe('miss → card', () => {
    it('builds a Basic card from the tested concept and the correct answer with a one-line rationale', () => {
        const q = question({ source_doc_name: 'endo.md', source_excerpt: 'Beta cells secrete insulin.' });
        q.rationales![1] = 'Correct: Insulin, released when glucose rises.';
        const d = questionToCardDraft(q);
        expect(d).toEqual({
            front: '<p>Insulin-secreting islet cells?</p>',
            back: '<p><strong>Beta cells</strong></p><p>Insulin, released when glucose rises.</p>',
            format: 'basic',
            source: 'question-bank',
            source_doc_name: 'endo.md',
            source_ref: null,
            source_excerpt: 'Beta cells secrete insulin.',
        });
    });

    it('falls back to the stem and the explanation, and escapes HTML', () => {
        const d = questionToCardDraft(question({ concept: null, rationales: null, stem: 'Is 2 < 3?', choices: ['Yes <b>', 'No'], correct_index: 0 }));
        expect(d.front).toBe('<p>Is 2 &lt; 3?</p>');
        expect(d.back).toBe('<p><strong>Yes &lt;b&gt;</strong></p><p>Insulin comes from beta cells.</p>');
        expect(firstSentence('One. Two.')).toBe('One.');
    });

    it('turns generated questions into source-linked drafts', () => {
        const chunk = { id: 4, text: 'The pancreas has islets. Insulin is secreted by beta cells of the islets.' };
        const [ins] = generatedToInserts([{
            stem: 'Which cells secrete insulin?', choices: ['Alpha', 'Beta cells', 'Delta', 'PP'], correct_index: 1,
            explanation: 'e', rationales: ['1', '2', '3', '4'], difficulty: 'hard', chunk_id: 4, system: 'endo', concept: 'c',
        }], new Map([[4, chunk]]), chunkStarts([chunk], 'endo.md'), 'endo.md', 'step1');
        expect(ins).toMatchObject({ status: 'draft', system_key: 'endo', exam_key: 'step1', difficulty: 'hard', source_doc_name: 'endo.md' });
        expect(ins.source_excerpt).toContain('beta cells');
        expect(JSON.parse(String(ins.source_ref))).toMatchObject({ chunk: 4 });
    });
});
