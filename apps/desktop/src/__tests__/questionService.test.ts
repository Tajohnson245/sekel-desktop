import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// SEKEL-172: the question bank in SQLite — schema, drafts → bank, attempts
// (correctness decided from the stored answer), block pools, the bank
// summary, attempt history, related-card search, and the sync wiring.

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('../main/backup/deletionLog', () => ({
    logDeckDeletion: vi.fn(), logNoteDeletion: vi.fn(), logAllNotesInDeckDeletion: vi.fn(), logAllDecksDeletion: vi.fn(),
}));

import { createDeck, createNoteWithCards } from '../main/db/service';
import { basicNoteTypeId } from '../main/db/draftService';
import {
    acceptQuestionDrafts, buildQuestionPool, deleteQuestions, examSystemKeys, fetchAttemptHistory, fetchQuestions,
    findRelatedCards, questionBankSummary, recordAttempts, relatedSearchTerms, saveQuestions, setQuestionFlag,
} from '../main/db/questionService';
import { sanitizeAttempts, sanitizeQuestionInserts } from '../ipc/questions';
import { applyRemoteRow, serializeEntry } from '../main/sync/codec';
import { countOutbox, readOutbox } from '../main/sync/outbox';
import { BASE_SYNC_TABLE_NAMES, SYNC_TABLE_NAMES, unsupportedTables } from '../main/sync/tables';
import type { QuestionInsert } from '@sekel/db';

const U = 'u1';
const OTHER = 'u2';

function setupDb(upTo = MIGRATIONS.length): Database.Database {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = ON');
    d.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)');
    for (let i = 0; i < upTo; i++) {
        d.exec(MIGRATIONS[i]);
        d.prepare('INSERT INTO schema_version (version) VALUES (?)').run(i + 1);
    }
    return d;
}

const q = (over: Partial<QuestionInsert> = {}): QuestionInsert => ({
    stem: 'Which cells of the pancreatic islets secrete insulin?',
    choices: ['Alpha cells', 'Beta cells', 'Delta cells', 'PP cells'],
    correct_index: 1,
    explanation: 'Insulin is made by beta cells.',
    rationales: ['Glucagon.', 'Insulin.', 'Somatostatin.', 'Pancreatic polypeptide.'],
    concept: 'Insulin-secreting islet cells',
    ...over,
});

let deckA: string;
let deckB: string;

beforeEach(() => {
    h.db = setupDb();
    deckA = createDeck({ user_id: U, name: 'Endocrine', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null }).id;
    deckB = createDeck({ user_id: U, name: 'Renal', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null }).id;
    const exam = (h.db.prepare(`INSERT INTO blueprint_exams (exam_key, label, updated_at) VALUES ('ex', 'Exam', 'x') RETURNING id`).get() as { id: number }).id;
    h.db.prepare(`INSERT INTO blueprint_systems (exam_id, system_key, label) VALUES (?, 'endo', 'Endocrine System')`).run(exam);
    h.db.prepare(`INSERT INTO blueprint_systems (exam_id, system_key, label) VALUES (?, 'renal', 'Renal & Urinary')`).run(exam);
});

describe('migration: questions + question_attempts', () => {
    it('creates both tables with sync capture triggers', () => {
        const triggers = (h.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync_question%'`).all() as { name: string }[]).map((r) => r.name).sort();
        expect(triggers).toEqual([
            'sync_question_attempts_ad', 'sync_question_attempts_ai', 'sync_question_attempts_au',
            'sync_questions_ad', 'sync_questions_ai', 'sync_questions_au',
        ]);
    });

    it('applies on top of the previous schema without touching existing rows', () => {
        h.db = setupDb(MIGRATIONS.length - 1);
        h.db.prepare("INSERT INTO card_drafts (id, user_id, front, back, created_at) VALUES ('d1', ?, 'Q', 'A', '2026-01-01')").run(U);
        h.db.exec(MIGRATIONS[MIGRATIONS.length - 1]);
        expect(h.db.prepare('SELECT COUNT(*) AS n FROM card_drafts').get()).toEqual({ n: 1 });
        expect(h.db.prepare('SELECT COUNT(*) AS n FROM questions').get()).toEqual({ n: 0 });
    });

    it('deleting a deck removes its questions and their attempts', () => {
        const [x] = saveQuestions(U, [q({ status: 'active', deck_id: deckA })]);
        recordAttempts(U, [{ question_id: x.id, chosen_index: 1, mode: 'tutor' }]);
        h.db.prepare('DELETE FROM decks WHERE id = ?').run(deckA);
        expect(h.db.prepare('SELECT COUNT(*) AS n FROM question_attempts').get()).toEqual({ n: 0 });
    });
});

describe('drafts → bank', () => {
    it('saves drafts without a deck, in run order, and accepts them into a deck', () => {
        const saved = saveQuestions(U, [q(), q({ stem: 'Second?' })]);
        expect(saved.map((s) => s.status)).toEqual(['draft', 'draft']);
        expect(saved[0].deck_id).toBeNull();
        expect(saved[0].choices).toEqual(['Alpha cells', 'Beta cells', 'Delta cells', 'PP cells']);
        expect(fetchQuestions(U, 'draft').map((s) => s.stem)).toEqual([saved[0].stem, 'Second?']);
        expect(acceptQuestionDrafts(U, [saved[0].id], deckA)).toBe(1);
        expect(fetchQuestions(U, 'active').map((s) => [s.id, s.deck_id])).toEqual([[saved[0].id, deckA]]);
        expect(fetchQuestions(U, 'draft')).toHaveLength(1);
    });

    it("refuses another user's deck and never touches another user's drafts", () => {
        const [mine] = saveQuestions(U, [q()]);
        const otherDeck = createDeck({ user_id: OTHER, name: 'X', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null }).id;
        expect(() => acceptQuestionDrafts(U, [mine.id], otherDeck)).toThrow(/deck not found/);
        expect(acceptQuestionDrafts(OTHER, [mine.id], otherDeck)).toBe(0);
        expect(deleteQuestions(OTHER, [mine.id])).toBe(0);
        expect(deleteQuestions(U, [mine.id])).toBe(1);
    });
});

describe('attempts', () => {
    it('decides correctness from the stored answer, not the caller', () => {
        const [x] = saveQuestions(U, [q({ status: 'active', deck_id: deckA })]);
        const out = recordAttempts(U, [
            { question_id: x.id, chosen_index: 1, mode: 'tutor', time_ms: 3000 },
            { question_id: x.id, chosen_index: 0, mode: 'exam', time_ms: -5 },
            { question_id: x.id, chosen_index: 9, mode: 'exam' },
            { question_id: x.id, chosen_index: null, mode: 'pretest' },
            { question_id: 'nope', chosen_index: 1, mode: 'tutor' },
        ]);
        expect(out.map((a) => [a.chosen_index, a.correct, a.time_ms, a.mode])).toEqual([
            [1, true, 3000, 'tutor'],
            [0, false, null, 'exam'],
            [null, false, null, 'exam'],
            [null, false, null, 'pretest'],
        ]);
    });

    it("skips another user's question", () => {
        const [x] = saveQuestions(U, [q({ status: 'active', deck_id: deckA })]);
        expect(recordAttempts(OTHER, [{ question_id: x.id, chosen_index: 1, mode: 'tutor' }])).toEqual([]);
    });
});

describe('block pools and summary', () => {
    function seedBank() {
        const qs = saveQuestions(U, [
            q({ status: 'active', deck_id: deckA, stem: 'A1', exam_key: 'ex', system_key: 'endo' }),
            q({ status: 'active', deck_id: deckA, stem: 'A2', exam_key: 'ex', system_key: 'endo' }),
            q({ status: 'active', deck_id: deckB, stem: 'B1', exam_key: 'ex', system_key: 'renal' }),
            q({ stem: 'draft' }),
        ]);
        recordAttempts(U, [
            { question_id: qs[0].id, chosen_index: 0, mode: 'tutor', created_at: '2026-11-01T10:00:00.000Z' },
            { question_id: qs[0].id, chosen_index: 1, mode: 'tutor', created_at: '2026-11-02T10:00:00.000Z' },
            { question_id: qs[1].id, chosen_index: 1, mode: 'tutor', created_at: '2026-11-01T10:00:00.000Z' },
            { question_id: qs[1].id, chosen_index: 3, mode: 'exam', created_at: '2026-11-03T10:00:00.000Z' },
        ]);
        setQuestionFlag(U, qs[2].id, true);
        return qs;
    }

    it('draws active questions only, filtered by deck, system and pool', () => {
        const qs = seedBank();
        const stems = (opts: Parameters<typeof buildQuestionPool>[1]) => buildQuestionPool(U, opts).map((x) => x.stem).sort();
        expect(stems({ limit: 10 })).toEqual(['A1', 'A2', 'B1']);
        expect(stems({ limit: 10, deckIds: [deckB] })).toEqual(['B1']);
        expect(stems({ limit: 10, systemKeys: ['endo'] })).toEqual(['A1', 'A2']);
        expect(stems({ limit: 10, pool: 'unseen' })).toEqual(['B1']);
        // Last attempt wrong: A2 (A1's latest is right).
        expect(stems({ limit: 10, pool: 'incorrect' })).toEqual(['A2']);
        expect(stems({ limit: 10, pool: 'flagged' })).toEqual(['B1']);
        expect(buildQuestionPool(U, { limit: 2 })).toHaveLength(2);
        expect(buildQuestionPool(OTHER, { limit: 10 })).toEqual([]);
        expect(qs).toHaveLength(4);
    });

    it('summarizes the bank by deck and system with labels', () => {
        seedBank();
        const s = questionBankSummary(U);
        expect(s).toMatchObject({ active: 3, drafts: 1, seen: 2, flagged: 1 });
        expect(s.byDeck).toEqual([
            { deckId: deckA, deckName: 'Endocrine', total: 2, unseen: 0, incorrect: 1 },
            { deckId: deckB, deckName: 'Renal', total: 1, unseen: 1, incorrect: 0 },
        ]);
        expect(s.bySystem.map((r) => [r.systemKey, r.label, r.total])).toEqual([
            ['endo', 'Endocrine System', 2],
            ['renal', 'Renal & Urinary', 1],
        ]);
        expect(examSystemKeys('ex')).toEqual(['endo', 'renal']);
    });

    it('returns the attempt history oldest first with deck and system labels', () => {
        seedBank();
        const rows = fetchAttemptHistory(U, null);
        expect(rows.map((r) => [r.createdAt.slice(0, 10), r.correct, r.mode, r.deckName, r.systemLabel])).toEqual([
            ['2026-11-01', false, 'tutor', 'Endocrine', 'Endocrine System'],
            ['2026-11-01', true, 'tutor', 'Endocrine', 'Endocrine System'],
            ['2026-11-02', true, 'tutor', 'Endocrine', 'Endocrine System'],
            ['2026-11-03', false, 'exam', 'Endocrine', 'Endocrine System'],
        ]);
        expect(fetchAttemptHistory(U, 1)).toEqual([]);
    });
});

describe('find related cards (miss → card)', () => {
    function note(front: string, back: string, suspended = false) {
        const { note: n, cards } = createNoteWithCards({
            user_id: U, deck_id: deckA, note_type_id: basicNoteTypeId(U), fields: { Front: front, Back: back }, tags: [],
        }, 1);
        if (suspended) h.db.prepare('UPDATE cards SET suspended = 1 WHERE id = ?').run(cards[0].id);
        return { noteId: n.id, cardId: cards[0].id };
    }

    it('orders search terms answer first, then concept, then stem', () => {
        expect(relatedSearchTerms({ ...q(), concept: q().concept ?? null }).map((t) => t.term).slice(0, 3)).toEqual(['beta', 'cells', 'insulin']);
    });

    it('finds notes sharing the key terms and reports which cards are suspended', () => {
        const hit = note('Which islet cells make insulin?', 'Beta cells', true);
        note('Glucagon comes from which cells?', 'Alpha cells');
        note('Unrelated: loop diuretics act where?', 'Thick ascending limb');
        const [x] = saveQuestions(U, [q({ status: 'active', deck_id: deckA })]);
        const hits = findRelatedCards(U, x.id);
        expect(hits[0]).toMatchObject({ noteId: hit.noteId, deckName: 'Endocrine', suspendedCardIds: [hit.cardId], cardIds: [hit.cardId] });
        expect(hits.some((r) => r.snippet.includes('loop diuretics'))).toBe(false);
        expect(findRelatedCards(OTHER, x.id)).toEqual([]);
    });
});

describe('sync wiring', () => {
    it('serializes and applies questions and attempts like other id-keyed rows', () => {
        h.db.prepare("UPDATE sync_state SET capture = 1 WHERE id = 1").run();
        const [x] = saveQuestions(U, [q({ status: 'active', deck_id: deckA, tags: ['t'] })]);
        const [a] = recordAttempts(U, [{ question_id: x.id, chosen_index: 1, mode: 'exam', block_id: '6f1c2c1e-9a8e-4f27-9d43-55c3b3f0a111' }]);
        const entries = readOutbox(h.db, U, 50).filter((e) => e.table_name.startsWith('question'));
        expect(entries.map((e) => e.table_name).sort()).toEqual(['question_attempts', 'questions']);
        const qPart = serializeEntry(h.db, entries.find((e) => e.table_name === 'questions')!, U);
        expect(qPart).toMatchObject({ kind: 'upsert', table: 'questions', value: { id: x.id, choices: q().choices, flagged: false, tags: ['t'] } });
        const aPart = serializeEntry(h.db, entries.find((e) => e.table_name === 'question_attempts')!, U);
        expect(aPart).toMatchObject({ value: { id: a.id, correct: true, chosen_index: 1, mode: 'exam' } });

        // Apply on a fresh device.
        const remoteQ = { ...(qPart as { value: Record<string, unknown> }).value, deleted_at: null };
        const remoteA = { ...(aPart as { value: Record<string, unknown> }).value, deleted_at: null };
        h.db = setupDb();
        createDeck({ user_id: U, name: 'Endocrine', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null });
        h.db.prepare('UPDATE decks SET id = ?').run(deckA);
        applyRemoteRow(h.db, 'questions', remoteQ, U, '');
        applyRemoteRow(h.db, 'question_attempts', remoteA, U, '');
        expect(fetchQuestions(U, 'active')[0]).toMatchObject({ id: x.id, choices: q().choices, tags: ['t'], flagged: false });
        expect(h.db.prepare('SELECT correct FROM question_attempts WHERE id = ?').get(a.id)).toEqual({ correct: 1 });
    });

    it('gates the new tables on what the server reports', () => {
        expect(BASE_SYNC_TABLE_NAMES).not.toContain('questions');
        expect(unsupportedTables(undefined)).toEqual(['questions', 'question_attempts']);
        expect(unsupportedTables(SYNC_TABLE_NAMES)).toEqual([]);
        h.db.prepare("UPDATE sync_state SET capture = 1 WHERE id = 1").run();
        saveQuestions(U, [q({ status: 'active', deck_id: deckA })]);
        createDeck({ user_id: U, name: 'Later', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null });
        const skip = unsupportedTables(undefined);
        expect(readOutbox(h.db, U, 50, skip).map((e) => e.table_name)).toEqual(['decks']);
        expect(countOutbox(h.db, U, skip).pending).toBe(1);
        expect(countOutbox(h.db, U).pending).toBe(2);
    });
});

describe('IPC validation', () => {
    it('accepts well-formed questions and rejects malformed ones', () => {
        const [clean] = sanitizeQuestionInserts([{ ...q(), status: 'bogus', difficulty: 'nightmare', tags: ['a', 3] }]);
        expect(clean).toMatchObject({ status: 'draft', difficulty: null, tags: ['a'] });
        expect(() => sanitizeQuestionInserts([{ ...q(), correct_index: 4 }])).toThrow(/correct_index/);
        expect(() => sanitizeQuestionInserts([{ ...q(), rationales: ['x'] }])).toThrow(/rationales/);
        expect(() => sanitizeQuestionInserts([{ ...q(), stem: ' ' }])).toThrow(/stem/);
        expect(() => sanitizeQuestionInserts('nope')).toThrow();
    });

    it('validates attempt modes', () => {
        expect(sanitizeAttempts([{ question_id: 'x', chosen_index: 2, mode: 'exam', time_ms: 5 }])).toEqual([
            { question_id: 'x', chosen_index: 2, mode: 'exam', time_ms: 5, block_id: null },
        ]);
        expect(() => sanitizeAttempts([{ question_id: 'x', mode: 'cram' }])).toThrow(/mode/);
    });
});

describe('find related cards: noise', () => {
    it('ignores notes that only share a generic word or two with the question', () => {
        createNoteWithCards({ user_id: U, deck_id: deckB, note_type_id: basicNoteTypeId(U), fields: { Front: 'Which distribution types are prohibited?', Back: 'Periodic payments' }, tags: [] }, 1);
        const [x] = saveQuestions(U, [q({ status: 'active', deck_id: deckA, concept: 'Islet cell type secreting insulin', stem: 'Which islet cell type secretes insulin?' })]);
        expect(findRelatedCards(U, x.id)).toEqual([]);
    });
});
