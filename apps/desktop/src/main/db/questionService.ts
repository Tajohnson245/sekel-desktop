/**
 * Question bank in SQLite (SEKEL-172): multiple-choice questions (drafts
 * from AI generation and the active bank), attempts, the pool a block draws
 * from, the bank summary, the attempt history Statistics reads, and the
 * "Find related cards" search behind miss → card.
 *
 * Correctness of an attempt is decided here from the stored correct_index,
 * never taken from the renderer.
 */

import { randomUUID } from 'node:crypto';
import { getDb } from './index';
import { searchNotes } from './noteSearch';
import { keyTerms, stem as stemOf } from '../../lib/textTerms';
import type {
    Question, QuestionAttempt, QuestionAttemptInsert, QuestionDifficulty, QuestionInsert, QuestionMode,
} from '@sekel/db';

export const QUESTION_MODES: readonly QuestionMode[] = ['tutor', 'exam', 'pretest'];
export type QuestionPool = 'all' | 'unseen' | 'incorrect' | 'flagged';
export const QUESTION_POOLS: readonly QuestionPool[] = ['all', 'unseen', 'incorrect', 'flagged'];
export const MAX_BLOCK_SIZE = 100;

type Row = Record<string, unknown>;

function parseArray(raw: unknown): string[] | null {
    if (typeof raw !== 'string' || !raw) return null;
    try {
        const v: unknown = JSON.parse(raw);
        return Array.isArray(v) ? v.map((x) => String(x)) : null;
    } catch {
        return null;
    }
}

export function rowToQuestion(r: Row): Question {
    return {
        id: String(r.id),
        user_id: String(r.user_id),
        deck_id: (r.deck_id as string | null) ?? null,
        status: r.status === 'draft' ? 'draft' : 'active',
        stem: String(r.stem ?? ''),
        choices: parseArray(r.choices) ?? [],
        correct_index: Number(r.correct_index ?? 0),
        explanation: (r.explanation as string | null) ?? null,
        rationales: parseArray(r.rationales),
        difficulty: (r.difficulty as QuestionDifficulty | null) ?? null,
        concept: (r.concept as string | null) ?? null,
        exam_key: (r.exam_key as string | null) ?? null,
        system_key: (r.system_key as string | null) ?? null,
        tags: parseArray(r.tags) ?? [],
        flagged: Number(r.flagged ?? 0) === 1,
        source_doc_name: (r.source_doc_name as string | null) ?? null,
        source_ref: (r.source_ref as string | null) ?? null,
        source_excerpt: (r.source_excerpt as string | null) ?? null,
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
    };
}

/**
 * Inserts questions in one transaction (default: drafts without a deck).
 * Without explicit `created_at`s each gets a distinct millisecond so a run
 * keeps its order.
 */
export function saveQuestions(userId: string, inserts: QuestionInsert[]): Question[] {
    if (!userId || inserts.length === 0) return [];
    const db = getDb();
    const base = Date.now();
    const stmt = db.prepare(`
        INSERT INTO questions (id, user_id, deck_id, status, stem, choices, correct_index, explanation, rationales,
                               difficulty, concept, exam_key, system_key, tags, flagged,
                               source_doc_name, source_ref, source_excerpt, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
    `);
    const ids: string[] = [];
    db.transaction(() => {
        inserts.forEach((q, i) => {
            const id = q.id ?? randomUUID();
            const created = q.created_at ?? new Date(base + i).toISOString();
            const status = q.status === 'active' && q.deck_id ? 'active' : 'draft';
            stmt.run(
                id, userId, status === 'active' ? q.deck_id : (q.deck_id ?? null), status,
                q.stem, JSON.stringify(q.choices), q.correct_index, q.explanation ?? null,
                q.rationales ? JSON.stringify(q.rationales) : null, q.difficulty ?? null, q.concept ?? null,
                q.exam_key ?? null, q.system_key ?? null, JSON.stringify(q.tags ?? []),
                q.source_doc_name ?? null, q.source_ref ?? null, q.source_excerpt ?? null,
                created, new Date().toISOString(),
            );
            ids.push(id);
        });
    })();
    return fetchQuestionsByIds(userId, ids);
}

export function fetchQuestionsByIds(userId: string, ids: string[]): Question[] {
    if (ids.length === 0) return [];
    const db = getDb();
    const out: Question[] = [];
    for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const rows = db.prepare(`SELECT * FROM questions WHERE user_id = ? AND id IN (${chunk.map(() => '?').join(',')})`)
            .all(userId, ...chunk) as Row[];
        out.push(...rows.map(rowToQuestion));
    }
    const order = new Map(ids.map((id, i) => [id, i]));
    return out.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

/** The user's questions: drafts (oldest first) or the active bank (newest first). */
export function fetchQuestions(userId: string, status: 'draft' | 'active'): Question[] {
    const rows = getDb().prepare(`
        SELECT * FROM questions WHERE user_id = ? AND status = ?
         ORDER BY ${status === 'draft' ? 'created_at ASC' : 'created_at DESC'}
    `).all(userId, status) as Row[];
    return rows.map(rowToQuestion);
}

/** Moves drafts into the bank under `deckId`. Returns how many were accepted. */
export function acceptQuestionDrafts(userId: string, ids: string[], deckId: string): number {
    const db = getDb();
    const deck = db.prepare('SELECT id FROM decks WHERE id = ? AND user_id = ?').get(deckId, userId);
    if (!deck) throw new Error('acceptQuestionDrafts: deck not found');
    const now = new Date().toISOString();
    const stmt = db.prepare(`UPDATE questions SET status = 'active', deck_id = ?, updated_at = ?
                              WHERE id = ? AND user_id = ? AND status = 'draft'`);
    let n = 0;
    db.transaction(() => {
        for (const id of ids) n += stmt.run(deckId, now, id, userId).changes;
    })();
    return n;
}

/** Deletes questions (own rows only; attempts cascade). Returns how many were removed. */
export function deleteQuestions(userId: string, ids: string[]): number {
    if (ids.length === 0) return 0;
    const db = getDb();
    const stmt = db.prepare('DELETE FROM questions WHERE id = ? AND user_id = ?');
    let n = 0;
    db.transaction(() => {
        for (const id of ids) n += stmt.run(id, userId).changes;
    })();
    return n;
}

export function setQuestionFlag(userId: string, id: string, flagged: boolean): boolean {
    return getDb().prepare('UPDATE questions SET flagged = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .run(flagged ? 1 : 0, new Date().toISOString(), id, userId).changes > 0;
}

function rowToAttempt(r: Row): QuestionAttempt {
    return {
        id: String(r.id),
        user_id: String(r.user_id),
        question_id: String(r.question_id),
        chosen_index: r.chosen_index == null ? null : Number(r.chosen_index),
        correct: Number(r.correct) === 1,
        time_ms: r.time_ms == null ? null : Number(r.time_ms),
        mode: r.mode as QuestionMode,
        block_id: (r.block_id as string | null) ?? null,
        created_at: String(r.created_at),
    };
}

/**
 * Records answers. `correct` comes from the stored question; attempts on
 * questions that aren't the user's are skipped. Returns the stored rows.
 */
export function recordAttempts(userId: string, attempts: QuestionAttemptInsert[]): QuestionAttempt[] {
    if (!userId || attempts.length === 0) return [];
    const db = getDb();
    const q = db.prepare('SELECT correct_index, choices FROM questions WHERE id = ? AND user_id = ?');
    const ins = db.prepare(`
        INSERT INTO question_attempts (id, user_id, question_id, chosen_index, correct, time_ms, mode, block_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const out: QuestionAttempt[] = [];
    const base = Date.now();
    db.transaction(() => {
        attempts.forEach((a, i) => {
            const question = q.get(a.question_id, userId) as { correct_index: number; choices: string } | undefined;
            if (!question) return;
            const nChoices = parseArray(question.choices)?.length ?? 0;
            const chosen = Number.isInteger(a.chosen_index) && (a.chosen_index as number) >= 0 && (a.chosen_index as number) < nChoices
                ? a.chosen_index as number
                : null;
            const correct = chosen !== null && chosen === Number(question.correct_index);
            const mode: QuestionMode = QUESTION_MODES.includes(a.mode) ? a.mode : 'tutor';
            const time = typeof a.time_ms === 'number' && Number.isFinite(a.time_ms) && a.time_ms >= 0
                ? Math.round(Math.min(a.time_ms, 24 * 3_600_000))
                : null;
            const row = {
                id: randomUUID(),
                user_id: userId,
                question_id: a.question_id,
                chosen_index: chosen,
                correct: correct ? 1 : 0,
                time_ms: time,
                mode,
                block_id: a.block_id ?? null,
                created_at: a.created_at ?? new Date(base + i).toISOString(),
            };
            ins.run(row.id, row.user_id, row.question_id, row.chosen_index, row.correct, row.time_ms, row.mode, row.block_id, row.created_at);
            out.push(rowToAttempt(row));
        });
    })();
    return out;
}

export interface QuestionPoolOptions {
    deckIds?: string[] | null;
    systemKeys?: string[] | null;
    pool?: QuestionPool;
    limit: number;
}

/**
 * Active questions for a block, in random order. Pools: 'unseen' never
 * attempted; 'incorrect' last attempt wrong; 'flagged' flagged for review.
 */
export function buildQuestionPool(userId: string, opts: QuestionPoolOptions): Question[] {
    const where = ["q.user_id = ?", "q.status = 'active'"];
    const params: unknown[] = [userId];
    if (opts.deckIds && opts.deckIds.length > 0) {
        where.push(`q.deck_id IN (${opts.deckIds.map(() => '?').join(',')})`);
        params.push(...opts.deckIds);
    }
    if (opts.systemKeys && opts.systemKeys.length > 0) {
        where.push(`q.system_key IN (${opts.systemKeys.map(() => '?').join(',')})`);
        params.push(...opts.systemKeys);
    }
    const pool = opts.pool ?? 'all';
    if (pool === 'unseen') where.push('NOT EXISTS (SELECT 1 FROM question_attempts a WHERE a.question_id = q.id)');
    if (pool === 'flagged') where.push('q.flagged = 1');
    if (pool === 'incorrect') {
        where.push(`(SELECT a.correct FROM question_attempts a WHERE a.question_id = q.id
                      ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) = 0`);
    }
    const limit = Math.max(1, Math.min(MAX_BLOCK_SIZE, Math.floor(opts.limit) || 1));
    const rows = getDb().prepare(`SELECT q.* FROM questions q WHERE ${where.join(' AND ')} ORDER BY random() LIMIT ?`)
        .all(...params, limit) as Row[];
    return rows.map(rowToQuestion);
}

export interface QuestionBankSummary {
    active: number;
    drafts: number;
    /** Active questions attempted at least once. */
    seen: number;
    flagged: number;
    byDeck: Array<{ deckId: string; deckName: string; total: number; unseen: number; incorrect: number }>;
    bySystem: Array<{ systemKey: string; label: string; total: number; unseen: number }>;
}

const LAST_WRONG = `(SELECT a.correct FROM question_attempts a WHERE a.question_id = q.id
                      ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) = 0`;
const SEEN = 'EXISTS (SELECT 1 FROM question_attempts a WHERE a.question_id = q.id)';
const SYSTEM_LABEL = `(SELECT bs.label FROM blueprint_systems bs JOIN blueprint_exams be ON be.id = bs.exam_id
                        WHERE be.exam_key = q.exam_key AND bs.system_key = q.system_key LIMIT 1)`;

export function questionBankSummary(userId: string): QuestionBankSummary {
    const db = getDb();
    const totals = db.prepare(`
        SELECT SUM(status = 'active') AS active, SUM(status = 'draft') AS drafts,
               SUM(status = 'active' AND ${SEEN}) AS seen, SUM(status = 'active' AND flagged = 1) AS flagged
          FROM questions q WHERE q.user_id = ?
    `).get(userId) as { active: number | null; drafts: number | null; seen: number | null; flagged: number | null };
    const byDeck = db.prepare(`
        SELECT q.deck_id AS deckId, d.name AS deckName, COUNT(*) AS total,
               SUM(NOT ${SEEN}) AS unseen, SUM(COALESCE(${LAST_WRONG}, 0)) AS incorrect
          FROM questions q JOIN decks d ON d.id = q.deck_id
         WHERE q.user_id = ? AND q.status = 'active'
         GROUP BY q.deck_id ORDER BY d.name COLLATE NOCASE
    `).all(userId) as Array<{ deckId: string; deckName: string; total: number; unseen: number; incorrect: number }>;
    const bySystem = db.prepare(`
        SELECT q.system_key AS systemKey, COALESCE(${SYSTEM_LABEL}, q.system_key) AS label, COUNT(*) AS total,
               SUM(NOT ${SEEN}) AS unseen
          FROM questions q
         WHERE q.user_id = ? AND q.status = 'active' AND q.system_key IS NOT NULL
         GROUP BY q.system_key ORDER BY label COLLATE NOCASE
    `).all(userId) as Array<{ systemKey: string; label: string; total: number; unseen: number }>;
    return {
        active: totals.active ?? 0,
        drafts: totals.drafts ?? 0,
        seen: totals.seen ?? 0,
        flagged: totals.flagged ?? 0,
        byDeck: byDeck.map((r) => ({ ...r, unseen: r.unseen ?? 0, incorrect: r.incorrect ?? 0 })),
        bySystem: bySystem.map((r) => ({ ...r, unseen: r.unseen ?? 0 })),
    };
}

export interface AttemptHistoryRow {
    questionId: string;
    correct: boolean;
    mode: QuestionMode;
    timeMs: number | null;
    createdAt: string;
    deckId: string | null;
    deckName: string | null;
    systemKey: string | null;
    systemLabel: string | null;
}

export const ATTEMPT_HISTORY_CAP = 10_000;

/** Attempts in the last `days` days (null: all), oldest first, with deck / system labels. */
export function fetchAttemptHistory(userId: string, days: number | null): AttemptHistoryRow[] {
    const since = days == null ? null : new Date(Date.now() - days * 86_400_000).toISOString();
    const rows = getDb().prepare(`
        SELECT a.question_id AS questionId, a.correct, a.mode, a.time_ms AS timeMs, a.created_at AS createdAt,
               q.deck_id AS deckId, d.name AS deckName, q.system_key AS systemKey, ${SYSTEM_LABEL} AS systemLabel
          FROM question_attempts a
          JOIN questions q ON q.id = a.question_id
          LEFT JOIN decks d ON d.id = q.deck_id
         WHERE a.user_id = ? ${since ? 'AND a.created_at >= ?' : ''}
         ORDER BY a.created_at DESC
         LIMIT ${ATTEMPT_HISTORY_CAP}
    `).all(...(since ? [userId, since] : [userId])) as Array<Omit<AttemptHistoryRow, 'correct'> & { correct: number }>;
    return rows.reverse().map((r) => ({ ...r, correct: Number(r.correct) === 1 }));
}

export interface RelatedCardHit {
    noteId: string;
    deckId: string;
    deckName: string;
    snippet: string;
    cardIds: string[];
    suspendedCardIds: string[];
    /** Weighted count of the question's key terms the note contains. */
    score: number;
}

/** Key terms to search for, most telling first: the correct answer (weight 2), then the concept and the stem. */
export function relatedSearchTerms(q: Pick<Question, 'choices' | 'correct_index' | 'concept' | 'stem'>, max = 6): Array<{ term: string; weight: number }> {
    const out: Array<{ term: string; weight: number }> = [];
    const seen = new Set<string>();
    const add = (text: string | null | undefined, weight: number) => {
        for (const t of keyTerms(text ?? '')) {
            const s = stemOf(t);
            if (seen.has(s) || t.length < 4) continue;
            seen.add(s);
            out.push({ term: t, weight });
        }
    };
    add(q.choices[q.correct_index], 2);
    add(q.concept, 1);
    add(q.stem, 1);
    return out.slice(0, max);
}

/**
 * "Find related cards" (miss → card): searches the user's notes for the
 * question's key terms with the command palette's note search (SEKEL-164)
 * and ranks notes by how many terms they contain. Each hit lists its cards
 * and which of them are suspended (the AnKing "unsuspend cards for missed
 * questions" workflow).
 */
export function findRelatedCards(userId: string, questionId: string, limit = 5): RelatedCardHit[] {
    const db = getDb();
    const row = db.prepare('SELECT * FROM questions WHERE id = ? AND user_id = ?').get(questionId, userId) as Row | undefined;
    if (!row) return [];
    const q = rowToQuestion(row);
    const terms = relatedSearchTerms(q);
    if (terms.length === 0) return [];
    const scores = new Map<string, { hit: { noteId: string; deckId: string; deckName: string; snippet: string }; score: number; answerHit: boolean }>();
    for (const { term, weight } of terms) {
        for (const hit of searchNotes(userId, term, 20)) {
            const cur = scores.get(hit.noteId);
            if (cur) {
                cur.score += weight;
                cur.answerHit ||= weight > 1;
            } else {
                scores.set(hit.noteId, { hit, score: weight, answerHit: weight > 1 });
            }
        }
    }
    // A word or two shared with the question's wording isn't "related": a note must
    // contain a term of the correct answer, or three of the question's terms.
    const ranked = [...scores.values()]
        .filter((s) => s.answerHit || s.score >= 3)
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.max(1, Math.min(20, limit)));
    if (ranked.length === 0) return [];
    const cardsOf = db.prepare('SELECT id, suspended FROM cards WHERE note_id = ? AND user_id = ? ORDER BY template_index');
    return ranked.map(({ hit, score }) => {
        const cards = cardsOf.all(hit.noteId, userId) as Array<{ id: string; suspended: number }>;
        return {
            ...hit,
            cardIds: cards.map((c) => c.id),
            suspendedCardIds: cards.filter((c) => Number(c.suspended) === 1).map((c) => c.id),
            score,
        };
    });
}

/** System keys of an exam blueprint (for tagging generated questions). */
export function examSystemKeys(examKey: string): string[] {
    const rows = getDb().prepare(`
        SELECT bs.system_key FROM blueprint_systems bs JOIN blueprint_exams be ON be.id = bs.exam_id
         WHERE be.exam_key = ? ORDER BY bs.id
    `).all(examKey) as Array<{ system_key: string }>;
    return rows.map((r) => r.system_key);
}
