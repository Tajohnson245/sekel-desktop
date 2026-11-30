/**
 * "Why?" after a miss (SEKEL-171) — main-process client for the ai-proxy
 * `/explain-card` action.
 *
 * Sends only the card's question / answer text, its stored source excerpt (if
 * any) and the UI locale; the server owns the prompt. The reply is validated
 * with the same rules the server applies (supabase/functions/_shared/
 * explainCard.ts) before it reaches the renderer, and every failure maps to a
 * small set of codes the study screen can explain in words.
 */

import { aiProxyBaseUrl, createProxyFetch } from './openaiClient';
import {
    EXPLAIN_MAX_DOC_NAME_CHARS,
    EXPLAIN_MAX_EXCERPT_CHARS,
    EXPLAIN_MAX_FIELD_CHARS,
    normalizeExplainLocale,
    normalizeExplainResult,
    type ExplainResult,
} from '../../../supabase/functions/_shared/explainCard';

export type { ExplainResult };

export type ExplainErrorCode =
    /** The request never reached the server (no network, DNS, TLS…). */
    | 'offline'
    /** Signed out, or a guest account. */
    | 'sign_in'
    /** Today's AI allowance is used up. */
    | 'daily_limit'
    /** The deployed ai-proxy predates /explain-card. */
    | 'needs_update'
    /** AI isn't set up on the server, or the upstream key / credit is gone. */
    | 'unavailable'
    /** Nothing on the card to explain (e.g. an image-only card). */
    | 'no_text'
    /** Anything else: timeouts, upstream errors, unusable model output. */
    | 'error';

export type ExplainOutcome =
    | { ok: true; result: ExplainResult; cached: boolean }
    | { ok: false; code: ExplainErrorCode };

export interface ExplainInput {
    question: string;
    answer: string;
    excerpt: string | null;
    docName: string | null;
    locale: string;
}

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ExplainDeps {
    projectUrl: string;
    anonKey: string;
    getAccessToken: () => string | null;
    fetchImpl?: FetchLike;
    timeoutMs?: number;
}

const clamp = (s: string | null, max: number) => (s ? s.trim().slice(0, max) : s);

/** The JSON body for /explain-card: exactly the fields the server accepts. */
export function explainRequestBody(input: ExplainInput): Record<string, unknown> {
    return {
        question: clamp(input.question, EXPLAIN_MAX_FIELD_CHARS) ?? '',
        answer: clamp(input.answer, EXPLAIN_MAX_FIELD_CHARS) ?? '',
        excerpt: clamp(input.excerpt, EXPLAIN_MAX_EXCERPT_CHARS) || null,
        doc_name: clamp(input.docName, EXPLAIN_MAX_DOC_NAME_CHARS) || null,
        locale: normalizeExplainLocale(input.locale),
    };
}

/** Maps a non-2xx proxy reply to an error code. */
export function explainErrorCode(status: number, code: string | undefined): ExplainErrorCode {
    if (status === 401 || status === 403) return 'sign_in';
    if (status === 429 && code === 'daily_limit_reached') return 'daily_limit';
    // An older ai-proxy only knows /chat/completions and answers 404 for the rest.
    if (status === 404) return 'needs_update';
    if (code === 'not_configured' || code === 'upstream_auth' || code === 'insufficient_quota') return 'unavailable';
    return 'error';
}

/** Calls /explain-card once. Never throws. */
export async function requestExplanation(input: ExplainInput, deps: ExplainDeps): Promise<ExplainOutcome> {
    const body = explainRequestBody(input);
    if (!body.question && !body.answer) return { ok: false, code: 'no_text' };
    if (!deps.getAccessToken()) return { ok: false, code: 'sign_in' };

    const doFetch = createProxyFetch({
        getAccessToken: deps.getAccessToken,
        anonKey: deps.anonKey,
        fetchImpl: deps.fetchImpl,
    });
    let res: Response;
    try {
        res = await doFetch(`${aiProxyBaseUrl(deps.projectUrl)}/explain-card`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(deps.timeoutMs ?? 45_000),
        });
    } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        return { ok: false, code: name === 'TimeoutError' || name === 'AbortError' ? 'error' : 'offline' };
    }

    let json: unknown = null;
    try { json = await res.json(); } catch { /* non-JSON reply */ }
    if (!res.ok) {
        const code = (json as { error?: { code?: string } } | null)?.error?.code;
        return { ok: false, code: explainErrorCode(res.status, code) };
    }
    const parsed = normalizeExplainResult(json, !!body.excerpt);
    if (!parsed.ok) return { ok: false, code: 'error' };
    return { ok: true, result: parsed.result, cached: false };
}
