/**
 * Question bank (SEKEL-172) — main-process client for the ai-proxy
 * `/generate-mcq` action.
 *
 * Sends passages of the learner's material, a count, the UI locale and
 * optionally the exam's system keys / stems to avoid; the server owns the
 * prompt. A run larger than one request allows is split into batches over
 * the passages. Every reply is validated with the same rules the server
 * applies (supabase/functions/_shared/generateMcq.ts), and failures map to a
 * small set of codes the generator screen can explain in words.
 */

import { aiProxyBaseUrl, createProxyFetch } from './openaiClient';
import {
    MCQ_MAX_AVOID,
    MCQ_MAX_AVOID_CHARS,
    MCQ_MAX_CHUNKS,
    MCQ_MAX_CHUNK_CHARS,
    MCQ_MAX_QUESTIONS,
    MCQ_MAX_SYSTEMS,
    MCQ_MAX_TOTAL_CHARS,
    normalizeMcqLocale,
    normalizeMcqResult,
    type GeneratedMcq,
} from '../../../supabase/functions/_shared/generateMcq';

export type { GeneratedMcq };

/** Same meanings as the "Why?" error codes (main/ai/explainCard.ts). */
export type McqErrorCode = 'offline' | 'sign_in' | 'daily_limit' | 'needs_update' | 'unavailable' | 'no_text' | 'error';

export type McqOutcome =
    | { ok: true; questions: GeneratedMcq[]; dropped: number }
    | { ok: false; code: McqErrorCode };

export interface McqChunkInput {
    id: number;
    text: string;
}

export interface McqInput {
    chunks: McqChunkInput[];
    count: number;
    locale: string;
    depth?: 'essential' | 'detailed';
    systems?: string[];
    avoid?: string[];
}

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface McqDeps {
    projectUrl: string;
    anonKey: string;
    getAccessToken: () => string | null;
    fetchImpl?: FetchLike;
    timeoutMs?: number;
}

/** Most questions one generation run may ask for (several requests). */
export const MCQ_RUN_MAX = 30;
/** Passages shorter than this have nothing to ask about (headings, file markers). */
const MIN_CHUNK_CHARS = 120;

export interface McqBatch {
    chunks: McqChunkInput[];
    count: number;
}

/**
 * Splits a run into requests: at most MCQ_MAX_QUESTIONS questions each, the
 * passages spread across the requests in document order, each request within
 * the server's chunk / character limits. Questions per batch follow the
 * share of text it carries. Long passages are clipped, not dropped.
 */
export function planMcqBatches(chunks: McqChunkInput[], count: number): McqBatch[] {
    const total = Math.max(0, Math.min(MCQ_RUN_MAX, Math.floor(count)));
    const usable = chunks
        .map((c) => ({ id: c.id, text: c.text.trim().slice(0, MCQ_MAX_CHUNK_CHARS) }))
        .filter((c) => c.text.length >= MIN_CHUNK_CHARS);
    const pool = usable.length > 0
        ? usable
        : chunks.map((c) => ({ id: c.id, text: c.text.trim().slice(0, MCQ_MAX_CHUNK_CHARS) })).filter((c) => c.text);
    if (total === 0 || pool.length === 0) return [];

    const batchCount = Math.max(1, Math.ceil(total / MCQ_MAX_QUESTIONS));
    // Group passages into contiguous groups within the request limits.
    const groups: McqChunkInput[][] = [];
    let cur: McqChunkInput[] = [];
    let chars = 0;
    const perGroupTarget = Math.ceil(pool.length / batchCount);
    for (const c of pool) {
        const full = cur.length >= MCQ_MAX_CHUNKS || chars + c.text.length > MCQ_MAX_TOTAL_CHARS
            || (cur.length >= perGroupTarget && groups.length < batchCount - 1);
        if (cur.length > 0 && full) {
            groups.push(cur);
            cur = [];
            chars = 0;
        }
        cur.push(c);
        chars += c.text.length;
    }
    if (cur.length > 0) groups.push(cur);
    // Short material (fewer passages than requests): ask about the same passages again;
    // later requests are told to avoid the stems already written.
    for (let i = 0; groups.length < batchCount; i++) groups.push(groups[i]);

    // Questions per group, proportional to its text, at most 10 each.
    const lens = groups.map((g) => g.reduce((s, c) => s + c.text.length, 0));
    const sum = lens.reduce((a, b) => a + b, 0) || 1;
    const counts = lens.map((l) => Math.floor((l / sum) * total));
    let left = total - counts.reduce((a, b) => a + b, 0);
    for (let i = 0; left > 0 && i < groups.length * 2; i++) {
        const k = i % groups.length;
        if (counts[k] < MCQ_MAX_QUESTIONS) { counts[k]++; left--; }
    }
    // Groups over the per-request cap shed to groups with room.
    for (let k = 0; k < counts.length; k++) {
        while (counts[k] > MCQ_MAX_QUESTIONS) {
            const j = counts.findIndex((n) => n < MCQ_MAX_QUESTIONS);
            if (j < 0) break;
            counts[k]--; counts[j]++;
        }
    }
    return groups
        .map((g, i) => ({ chunks: g, count: Math.min(MCQ_MAX_QUESTIONS, counts[i]) }))
        .filter((b) => b.count > 0);
}

/** Maps a non-2xx proxy reply to an error code. */
export function mcqErrorCode(status: number, code: string | undefined): McqErrorCode {
    if (status === 401 || status === 403) return 'sign_in';
    if (status === 429 && code === 'daily_limit_reached') return 'daily_limit';
    // An older ai-proxy only knows its earlier actions and answers 404 for the rest.
    if (status === 404) return 'needs_update';
    if (code === 'not_configured' || code === 'upstream_auth' || code === 'insufficient_quota') return 'unavailable';
    return 'error';
}

/** One /generate-mcq request. Never throws. */
export async function requestMcqBatch(
    batch: McqBatch,
    opts: { locale: string; depth: 'essential' | 'detailed'; systems: string[]; avoid: string[] },
    deps: McqDeps,
): Promise<McqOutcome> {
    const doFetch = createProxyFetch({
        getAccessToken: deps.getAccessToken,
        anonKey: deps.anonKey,
        fetchImpl: deps.fetchImpl,
    });
    const body = {
        chunks: batch.chunks,
        count: batch.count,
        locale: normalizeMcqLocale(opts.locale),
        depth: opts.depth,
        systems: opts.systems,
        avoid: opts.avoid,
    };
    let res: Response;
    try {
        res = await doFetch(`${aiProxyBaseUrl(deps.projectUrl)}/generate-mcq`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(deps.timeoutMs ?? 120_000),
        });
    } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        return { ok: false, code: name === 'TimeoutError' || name === 'AbortError' ? 'error' : 'offline' };
    }
    let json: unknown = null;
    try { json = await res.json(); } catch { /* non-JSON reply */ }
    if (!res.ok) {
        const code = (json as { error?: { code?: string } } | null)?.error?.code;
        return { ok: false, code: mcqErrorCode(res.status, code) };
    }
    const parsed = normalizeMcqResult(json, {
        chunkIds: new Set(batch.chunks.map((c) => c.id)),
        systems: new Set(opts.systems),
        max: batch.count,
    });
    if (!parsed.ok) return { ok: false, code: 'error' };
    return { ok: true, questions: parsed.result.questions, dropped: parsed.result.dropped };
}

/**
 * A whole run: batches in sequence (each later batch is told to avoid the
 * stems already written). Partial success returns what was made; the first
 * failure code is returned only when nothing was made. Never throws.
 */
export async function generateMcqs(input: McqInput, deps: McqDeps): Promise<McqOutcome> {
    const batches = planMcqBatches(input.chunks, input.count);
    if (batches.length === 0) return { ok: false, code: 'no_text' };
    if (!deps.getAccessToken()) return { ok: false, code: 'sign_in' };
    const systems = (input.systems ?? []).slice(0, MCQ_MAX_SYSTEMS);
    const avoid = (input.avoid ?? []).map((s) => s.slice(0, MCQ_MAX_AVOID_CHARS));
    const out: GeneratedMcq[] = [];
    let dropped = 0;
    let firstError: McqErrorCode | null = null;
    for (const b of batches) {
        const res = await requestMcqBatch(b, {
            locale: input.locale,
            depth: input.depth ?? 'detailed',
            systems,
            avoid: [...avoid, ...out.map((q) => q.stem.slice(0, MCQ_MAX_AVOID_CHARS))].slice(-MCQ_MAX_AVOID),
        }, deps);
        if (res.ok) {
            out.push(...res.questions);
            dropped += res.dropped;
        } else {
            firstError ??= res.code;
            // No point trying the rest when the account / server can't do it.
            if (res.code !== 'error') break;
        }
    }
    if (out.length === 0) return { ok: false, code: firstError ?? 'error' };
    return { ok: true, questions: out, dropped };
}
