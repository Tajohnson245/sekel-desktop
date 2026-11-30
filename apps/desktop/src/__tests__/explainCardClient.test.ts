import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// SEKEL-171: "Why?" after a miss — the main-process client for the ai-proxy
// /explain-card action, the local explanation cache, and the IPC handler
// that ties them together.

const h = vi.hoisted(() => ({
    db: null as unknown as Database.Database,
    token: 'tok-1' as string | null,
    handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('../main/backup/cloudState', () => ({ getSession: () => (h.token ? { accessToken: h.token } : null) }));
vi.mock('@sekel/observability', () => ({
    instrumentedHandle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => { h.handlers.set(channel, fn); },
}));

import { explainErrorCode, explainRequestBody, requestExplanation, type ExplainDeps } from '../main/ai/explainCard';
import { explanationHash, getCachedExplanation, saveExplanation } from '../main/db/explanationCache';
import { explainCard, setupExplainHandlers } from '../ipc/explain';

const OK = { hint: 'Beta builds insulin.', explanation: 'Beta cells release insulin when glucose rises.', grounded: true, unsupported_reason: null, has_source: true };

function json(status: number, body: unknown) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function deps(responses: Array<() => Response | Promise<Response>>, token: string | null = 'tok-1') {
    const calls: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? '{}')) });
        const next = responses.shift();
        if (!next) throw new Error('unexpected extra request');
        return next();
    });
    const d: ExplainDeps = { projectUrl: 'https://proj.supabase.co/', anonKey: 'anon', getAccessToken: () => token, fetchImpl };
    return { d, calls, fetchImpl };
}

const input = { question: 'Which cells secrete insulin?', answer: 'Beta cells', excerpt: 'Insulin comes from beta cells.', docName: 'endo.pdf', locale: 'de-DE' };

describe('requestExplanation', () => {
    it('posts only card text, excerpt and locale to /explain-card as the user', async () => {
        const { d, calls } = deps([() => json(200, OK)]);
        const out = await requestExplanation(input, d);
        expect(out).toEqual({ ok: true, result: OK, cached: false });
        expect(calls[0].url).toBe('https://proj.supabase.co/functions/v1/ai-proxy/explain-card');
        expect(calls[0].headers.get('authorization')).toBe('Bearer tok-1');
        expect(calls[0].headers.get('apikey')).toBe('anon');
        expect(calls[0].body).toEqual({
            question: 'Which cells secrete insulin?', answer: 'Beta cells', excerpt: 'Insulin comes from beta cells.', doc_name: 'endo.pdf', locale: 'de',
        });
    });

    it('validates the reply: grounded cannot be true without an excerpt, junk is an error', async () => {
        const a = deps([() => json(200, OK)]);
        const out = await requestExplanation({ ...input, excerpt: null, docName: null }, a.d);
        expect(out.ok && out.result).toMatchObject({ grounded: false, has_source: false });

        const b = deps([() => json(200, { hint: 'x' })]);
        expect(await requestExplanation(input, b.d)).toEqual({ ok: false, code: 'error' });
    });

    it('is offline when the request never reaches the server', async () => {
        const { d } = deps([() => { throw new TypeError('fetch failed'); }]);
        expect(await requestExplanation(input, d)).toEqual({ ok: false, code: 'offline' });
    });

    it('says the server needs an update when the deployed proxy predates the action', async () => {
        const { d } = deps([() => json(404, { error: { code: 'not_found', message: 'Only /chat/completions is available.' } })]);
        expect(await requestExplanation(input, d)).toEqual({ ok: false, code: 'needs_update' });
    });

    it('maps the daily limit and sign-in errors', async () => {
        const limit = deps([() => json(429, { error: { code: 'daily_limit_reached' } })]);
        expect(await requestExplanation(input, limit.d)).toEqual({ ok: false, code: 'daily_limit' });
        const signedOut = deps([], null);
        expect(await requestExplanation(input, signedOut.d)).toEqual({ ok: false, code: 'sign_in' });
        expect(signedOut.fetchImpl).not.toHaveBeenCalled();
    });

    it('does not call the AI for a card with no text', async () => {
        const { d, fetchImpl } = deps([]);
        expect(await requestExplanation({ ...input, question: ' ', answer: '' }, d)).toEqual({ ok: false, code: 'no_text' });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('maps status codes', () => {
        expect(explainErrorCode(401, 'unauthorized')).toBe('sign_in');
        expect(explainErrorCode(403, 'forbidden')).toBe('sign_in');
        expect(explainErrorCode(503, 'not_configured')).toBe('unavailable');
        expect(explainErrorCode(502, 'insufficient_quota')).toBe('unavailable');
        expect(explainErrorCode(502, 'bad_model_output')).toBe('error');
        expect(explainErrorCode(429, 'rate_limit_exceeded')).toBe('error');
    });

    it('clamps text to the server limits', () => {
        const body = explainRequestBody({ ...input, question: 'q'.repeat(5000), excerpt: 'e'.repeat(5000) });
        expect((body.question as string).length).toBe(2000);
        expect((body.excerpt as string).length).toBe(1500);
    });
});

// ── Cache + IPC, on the real migrations ──────────────────────────────────────

const U = 'u1';
const TS = '2026-11-01T00:00:00.000Z';

function setupDb(): Database.Database {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = OFF');
    d.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)');
    for (let i = 0; i < MIGRATIONS.length; i++) {
        d.exec(MIGRATIONS[i]);
        d.prepare('INSERT INTO schema_version (version) VALUES (?)').run(i + 1);
    }
    d.pragma('foreign_keys = ON');
    d.prepare(`INSERT INTO note_types (id, user_id, name, created_at, updated_at) VALUES ('nt', ?, 'Basic', ?, ?)`).run(U, TS, TS);
    d.prepare(`INSERT INTO decks (id, user_id, name, created_at, updated_at) VALUES ('d1', ?, 'D', ?, ?)`).run(U, TS, TS);
    return d;
}

function addNote(id: string, source: { excerpt?: string | null; doc?: string | null } = {}) {
    h.db.prepare(`INSERT INTO notes (id, user_id, deck_id, note_type_id, fields, tags, created_at, updated_at,
                                     source_doc_name, source_excerpt)
                  VALUES (?, ?, 'd1', 'nt', '{}', '[]', ?, ?, ?, ?)`)
        .run(id, U, TS, TS, source.doc ?? null, source.excerpt ?? null);
}

describe('note_explanations cache', () => {
    beforeEach(() => { h.db = setupDb(); addNote('n1'); });
    afterEach(() => h.db.close());

    it('is a local-only table (no sync triggers)', () => {
        const triggers = h.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'note_explanations'`).all();
        expect(triggers).toEqual([]);
    });

    it('stores and reads back an explanation per note, locale and text', () => {
        const hash = explanationHash({ question: 'Q', answer: 'A', excerpt: null });
        expect(getCachedExplanation('n1', 'en', hash)).toBeNull();
        saveExplanation('n1', 'en', hash, OK);
        expect(getCachedExplanation('n1', 'en', hash)).toEqual(OK);
        expect(getCachedExplanation('n1', 'de', hash)).toBeNull();
        // An edited card is different text: a miss.
        expect(getCachedExplanation('n1', 'en', explanationHash({ question: 'Q2', answer: 'A', excerpt: null }))).toBeNull();
    });

    it('goes away with its note, and skips notes that are not local', () => {
        const hash = explanationHash({ question: 'Q', answer: 'A', excerpt: null });
        saveExplanation('n1', 'en', hash, OK);
        saveExplanation('missing', 'en', hash, OK);
        expect(h.db.prepare('SELECT COUNT(*) AS n FROM note_explanations').get()).toEqual({ n: 1 });
        h.db.prepare(`DELETE FROM notes WHERE id = 'n1'`).run();
        expect(h.db.prepare('SELECT COUNT(*) AS n FROM note_explanations').get()).toEqual({ n: 0 });
    });
});

describe('ai:explainCard', () => {
    const realFetch = globalThis.fetch;
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        h.db = setupDb();
        h.token = 'tok-1';
        process.env.VITE_SUPABASE_PROJECT_URL = 'https://proj.supabase.co';
        process.env.VITE_SUPABASE_ANON_KEY = 'anon';
        fetchMock = vi.fn(async () => json(200, OK));
        globalThis.fetch = fetchMock as unknown as typeof fetch;
    });
    afterEach(() => {
        globalThis.fetch = realFetch;
        h.db.close();
    });

    it('registers the channel', () => {
        setupExplainHandlers();
        expect(h.handlers.has('ai:explainCard')).toBe(true);
    });

    it('adds the stored excerpt itself, caches the answer, and serves repeats from the cache', async () => {
        addNote('n1', { excerpt: 'Insulin comes from beta cells.', doc: 'endo.pdf' });
        const payload = { noteId: 'n1', question: 'Which cells?', answer: 'Beta cells', locale: 'en' };

        const first = await explainCard(payload);
        expect(first).toEqual({ ok: true, result: OK, cached: false });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
        const sent = JSON.parse(String(init.body));
        expect(sent).toMatchObject({ excerpt: 'Insulin comes from beta cells.', doc_name: 'endo.pdf', locale: 'en' });

        const second = await explainCard(payload);
        expect(second).toEqual({ ok: true, result: OK, cached: true });
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // Regenerate skips the cache.
        const again = await explainCard({ ...payload, regenerate: true });
        expect(again).toMatchObject({ ok: true, cached: false });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not cache failures', async () => {
        addNote('n2');
        fetchMock.mockImplementationOnce(async () => { throw new TypeError('fetch failed'); });
        const payload = { noteId: 'n2', question: 'Q', answer: 'A', locale: 'fr' };
        expect(await explainCard(payload)).toEqual({ ok: false, code: 'offline' });
        expect(await explainCard(payload)).toMatchObject({ ok: true, cached: false });
    });

    it('rejects malformed payloads without calling the AI', async () => {
        expect(await explainCard({ noteId: '', question: 'Q', answer: 'A' })).toEqual({ ok: false, code: 'error' });
        expect(await explainCard(null)).toEqual({ ok: false, code: 'error' });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
