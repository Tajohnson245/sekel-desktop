/**
 * "Why?" after a miss (SEKEL-171): `ai:explainCard`.
 *
 * The renderer sends the note id and the card's question / answer text as the
 * learner saw it; main adds the stored source excerpt itself (the renderer
 * can't substitute another one), checks the local cache, and otherwise asks
 * the ai-proxy `/explain-card` action.
 */

import { instrumentedHandle } from '@sekel/observability';
import { getSession } from '../main/backup/cloudState';
import { fetchNoteSource } from '../main/db/draftService';
import { explanationHash, getCachedExplanation, saveExplanation } from '../main/db/explanationCache';
import { requestExplanation, type ExplainOutcome } from '../main/ai/explainCard';
import { normalizeExplainLocale } from '../../supabase/functions/_shared/explainCard';

export interface ExplainCardPayload {
    noteId: string;
    question: string;
    answer: string;
    locale: string;
    /** Skip the cache and ask again ("Regenerate"). */
    regenerate?: boolean;
}

function readPayload(raw: unknown): ExplainCardPayload | null {
    if (!raw || typeof raw !== 'object') return null;
    const p = raw as Record<string, unknown>;
    if (typeof p.noteId !== 'string' || !p.noteId) return null;
    if (typeof p.question !== 'string' || typeof p.answer !== 'string') return null;
    return {
        noteId: p.noteId,
        question: p.question,
        answer: p.answer,
        locale: typeof p.locale === 'string' ? p.locale : 'en',
        regenerate: p.regenerate === true,
    };
}

export async function explainCard(raw: unknown): Promise<ExplainOutcome> {
    const payload = readPayload(raw);
    if (!payload) return { ok: false, code: 'error' };
    const locale = normalizeExplainLocale(payload.locale);
    const source = fetchNoteSource(payload.noteId);
    const excerpt = source?.source_excerpt?.trim() || null;
    const docName = source?.source_doc_name ?? null;
    const hash = explanationHash({ question: payload.question, answer: payload.answer, excerpt });

    if (!payload.regenerate) {
        const cached = getCachedExplanation(payload.noteId, locale, hash);
        if (cached) return { ok: true, result: cached, cached: true };
    }

    const projectUrl = process.env.VITE_SUPABASE_PROJECT_URL;
    const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
    if (!projectUrl || !anonKey) return { ok: false, code: 'unavailable' };

    const outcome = await requestExplanation(
        { question: payload.question, answer: payload.answer, excerpt, docName, locale },
        { projectUrl, anonKey, getAccessToken: () => getSession()?.accessToken ?? null },
    );
    if (outcome.ok) {
        try {
            saveExplanation(payload.noteId, locale, hash, outcome.result);
        } catch { /* the cache is a convenience; never fail the answer on it */ }
    }
    return outcome;
}

export function setupExplainHandlers(): void {
    instrumentedHandle('ai:explainCard', (_e, payload: unknown) => explainCard(payload));
}
