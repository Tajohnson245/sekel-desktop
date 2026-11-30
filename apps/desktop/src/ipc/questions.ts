/**
 * Question bank IPC (SEKEL-172): `questions:*`.
 *
 * Generation goes through the ai-proxy `/generate-mcq` action (main adds the
 * exam's system keys itself); drafts, the bank, blocks, attempts, related
 * cards and stats are local SQLite (main/db/questionService.ts).
 */

import { instrumentedHandle } from '@sekel/observability';
import { getSession } from '../main/backup/cloudState';
import { generateMcqs, MCQ_RUN_MAX, type McqOutcome } from '../main/ai/generateMcq';
import {
    acceptQuestionDrafts, buildQuestionPool, deleteQuestions, examSystemKeys, fetchAttemptHistory, fetchQuestions,
    findRelatedCards, questionBankSummary, QUESTION_MODES, QUESTION_POOLS, recordAttempts, saveQuestions,
    setQuestionFlag, type QuestionPool,
} from '../main/db/questionService';
import type { QuestionAttemptInsert, QuestionInsert, QuestionMode } from '@sekel/db';

const MAX_INSERTS = 200;
const MAX_TEXT = 4_000;

function fail(channel: string, message: string): never {
    throw new Error(`IPC validation failed (${channel}): ${message}`);
}

function userIdOf(channel: string, v: unknown): string {
    if (typeof v !== 'string' || !v) fail(channel, 'userId must be a non-empty string');
    return v;
}

function idsOf(channel: string, v: unknown): string[] {
    if (!Array.isArray(v)) fail(channel, 'ids must be an array');
    return v.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 5000);
}

const optText = (v: unknown, max = MAX_TEXT): string | null =>
    typeof v === 'string' && v.trim() ? v.slice(0, max) : null;

/** Validates question inserts from the renderer; throws on a malformed one. */
export function sanitizeQuestionInserts(raw: unknown): QuestionInsert[] {
    const ch = 'questions:save';
    if (!Array.isArray(raw)) fail(ch, 'questions must be an array');
    if (raw.length > MAX_INSERTS) fail(ch, `at most ${MAX_INSERTS} questions`);
    return raw.map((q, i) => {
        if (!q || typeof q !== 'object') fail(ch, `question ${i} must be an object`);
        const r = q as Record<string, unknown>;
        if (typeof r.stem !== 'string' || !r.stem.trim()) fail(ch, `question ${i}: stem is required`);
        if (!Array.isArray(r.choices) || r.choices.length < 2 || r.choices.length > 6
            || !r.choices.every((c) => typeof c === 'string' && c.trim())) {
            fail(ch, `question ${i}: choices must be 2–6 non-empty strings`);
        }
        const choices = (r.choices as string[]).map((c) => c.slice(0, 1000));
        if (!Number.isInteger(r.correct_index) || (r.correct_index as number) < 0 || (r.correct_index as number) >= choices.length) {
            fail(ch, `question ${i}: correct_index out of range`);
        }
        let rationales: string[] | null = null;
        if (r.rationales != null) {
            if (!Array.isArray(r.rationales) || r.rationales.length !== choices.length || !r.rationales.every((x) => typeof x === 'string')) {
                fail(ch, `question ${i}: rationales must match choices`);
            }
            rationales = (r.rationales as string[]).map((x) => x.slice(0, 1000));
        }
        const difficulty = r.difficulty === 'easy' || r.difficulty === 'medium' || r.difficulty === 'hard' ? r.difficulty : null;
        return {
            ...(typeof r.id === 'string' && r.id ? { id: r.id } : {}),
            ...(typeof r.created_at === 'string' && r.created_at ? { created_at: r.created_at } : {}),
            stem: r.stem.slice(0, MAX_TEXT),
            choices,
            correct_index: r.correct_index as number,
            explanation: optText(r.explanation),
            rationales,
            difficulty,
            concept: optText(r.concept, 300),
            exam_key: optText(r.exam_key, 100),
            system_key: optText(r.system_key, 100),
            tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string').slice(0, 30) : [],
            status: r.status === 'active' ? 'active' : 'draft',
            deck_id: optText(r.deck_id, 100),
            source_doc_name: optText(r.source_doc_name, 500),
            source_ref: optText(r.source_ref, 500),
            source_excerpt: optText(r.source_excerpt, 2000),
        };
    });
}

export function sanitizeAttempts(raw: unknown): QuestionAttemptInsert[] {
    const ch = 'questions:recordAttempts';
    if (!Array.isArray(raw)) fail(ch, 'attempts must be an array');
    if (raw.length > 500) fail(ch, 'at most 500 attempts');
    return raw.map((a, i) => {
        if (!a || typeof a !== 'object') fail(ch, `attempt ${i} must be an object`);
        const r = a as Record<string, unknown>;
        if (typeof r.question_id !== 'string' || !r.question_id) fail(ch, `attempt ${i}: question_id is required`);
        if (!QUESTION_MODES.includes(r.mode as QuestionMode)) fail(ch, `attempt ${i}: mode must be tutor, exam or pretest`);
        return {
            question_id: r.question_id,
            chosen_index: Number.isInteger(r.chosen_index) ? r.chosen_index as number : null,
            mode: r.mode as QuestionMode,
            time_ms: typeof r.time_ms === 'number' ? r.time_ms : null,
            block_id: typeof r.block_id === 'string' && r.block_id ? r.block_id : null,
            ...(typeof r.created_at === 'string' && r.created_at ? { created_at: r.created_at } : {}),
        };
    });
}

export interface GenerateQuestionsPayload {
    chunks: Array<{ id: number; text: string }>;
    count: number;
    locale: string;
    depth?: 'essential' | 'detailed';
    examKey?: string | null;
    avoid?: string[];
}

export async function generateQuestions(raw: unknown): Promise<McqOutcome> {
    if (!raw || typeof raw !== 'object') return { ok: false, code: 'error' };
    const p = raw as Record<string, unknown>;
    const chunks = Array.isArray(p.chunks)
        ? p.chunks
            .filter((c): c is { id: number; text: string } =>
                !!c && typeof c === 'object' && Number.isInteger((c as { id: unknown }).id) && typeof (c as { text: unknown }).text === 'string')
            .slice(0, 400)
        : [];
    const count = Number.isInteger(p.count) ? Math.max(1, Math.min(MCQ_RUN_MAX, p.count as number)) : 5;
    const examKey = typeof p.examKey === 'string' && p.examKey ? p.examKey : null;
    const projectUrl = process.env.VITE_SUPABASE_PROJECT_URL;
    const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
    if (!projectUrl || !anonKey) return { ok: false, code: 'unavailable' };
    return generateMcqs({
        chunks,
        count,
        locale: typeof p.locale === 'string' ? p.locale : 'en',
        depth: p.depth === 'essential' ? 'essential' : 'detailed',
        systems: examKey ? examSystemKeys(examKey) : [],
        avoid: Array.isArray(p.avoid) ? p.avoid.filter((s): s is string => typeof s === 'string') : [],
    }, { projectUrl, anonKey, getAccessToken: () => getSession()?.accessToken ?? null });
}

export function setupQuestionHandlers(): void {
    instrumentedHandle('questions:generate', (_e, payload: unknown) => generateQuestions(payload));

    instrumentedHandle('questions:save', (_e, userId: unknown, inserts: unknown) =>
        saveQuestions(userIdOf('questions:save', userId), sanitizeQuestionInserts(inserts)));

    instrumentedHandle('questions:list', (_e, userId: unknown, status: unknown) =>
        fetchQuestions(userIdOf('questions:list', userId), status === 'draft' ? 'draft' : 'active'));

    instrumentedHandle('questions:acceptDrafts', (_e, userId: unknown, ids: unknown, deckId: unknown) => {
        if (typeof deckId !== 'string' || !deckId) fail('questions:acceptDrafts', 'deckId must be a non-empty string');
        return acceptQuestionDrafts(userIdOf('questions:acceptDrafts', userId), idsOf('questions:acceptDrafts', ids), deckId);
    });

    instrumentedHandle('questions:delete', (_e, userId: unknown, ids: unknown) =>
        deleteQuestions(userIdOf('questions:delete', userId), idsOf('questions:delete', ids)));

    instrumentedHandle('questions:setFlag', (_e, userId: unknown, id: unknown, flagged: unknown) => {
        if (typeof id !== 'string' || !id) fail('questions:setFlag', 'id must be a non-empty string');
        return setQuestionFlag(userIdOf('questions:setFlag', userId), id, flagged === true);
    });

    instrumentedHandle('questions:buildBlock', (_e, userId: unknown, opts: unknown) => {
        const o = (opts && typeof opts === 'object' ? opts : {}) as Record<string, unknown>;
        const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : null);
        return buildQuestionPool(userIdOf('questions:buildBlock', userId), {
            deckIds: strs(o.deckIds),
            systemKeys: strs(o.systemKeys),
            pool: QUESTION_POOLS.includes(o.pool as QuestionPool) ? o.pool as QuestionPool : 'all',
            limit: typeof o.limit === 'number' ? o.limit : 10,
        });
    });

    instrumentedHandle('questions:recordAttempts', (_e, userId: unknown, attempts: unknown) =>
        recordAttempts(userIdOf('questions:recordAttempts', userId), sanitizeAttempts(attempts)));

    instrumentedHandle('questions:summary', (_e, userId: unknown) =>
        questionBankSummary(userIdOf('questions:summary', userId)));

    instrumentedHandle('questions:history', (_e, userId: unknown, days: unknown) =>
        fetchAttemptHistory(userIdOf('questions:history', userId), typeof days === 'number' && days > 0 ? Math.min(days, 3650) : null));

    instrumentedHandle('questions:findRelatedCards', (_e, userId: unknown, questionId: unknown) => {
        if (typeof questionId !== 'string' || !questionId) fail('questions:findRelatedCards', 'questionId must be a non-empty string');
        return findRelatedCards(userIdOf('questions:findRelatedCards', userId), questionId);
    });
}
