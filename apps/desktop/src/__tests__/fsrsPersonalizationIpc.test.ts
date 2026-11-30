import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';
import { simulateReviewRows } from './helpers/fsrsSim';

// SEKEL-170: the main-process side of personalized FSRS — training set from
// the real reviews table, single-flight optimize, and the fsrs:* IPC.

const h = vi.hoisted(() => ({
    db: null as unknown as Database.Database,
    handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn(() => { throw new Error('no utility process in tests'); }) } }));
vi.mock('@sekel/observability', () => ({
    instrumentedHandle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => { h.handlers.set(channel, fn); },
    createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
    consoleTransport: {},
}));

import { getPersonalizationStatus, loadTrainingSet, optimizeForUser, setOptimizerRunner } from '../main/fsrs/service';
import { optimizeTrainingSet } from '../main/fsrs/optimizerCore';
import { setupFsrsHandlers } from '../ipc/fsrs';
import { getPersonalizedWeights, setPersonalizedWeights } from '../lib/fsrs';
import { MIN_TRAINING_REVIEWS } from '../lib/fsrsPersonalization';

const U = 'u1';

function setupDb(): Database.Database {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = OFF');
    d.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)');
    for (let i = 0; i < MIGRATIONS.length; i++) {
        d.exec(MIGRATIONS[i]);
        d.prepare('INSERT INTO schema_version (version) VALUES (?)').run(i + 1);
    }
    return d;
}

function seed(cards: number, perCard: number, user = U) {
    const ins = h.db.prepare(`INSERT INTO reviews (id, user_id, card_id, rating, review_time, state_before, stability_before,
        difficulty_before, state_after, stability_after, difficulty_after, scheduled_days, review_type, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'review', 1, 5, 1, ?, ?)`);
    const rows = simulateReviewRows({ cards, reviewsPerCard: perCard, seed: 9, cardPrefix: `${user}-c` });
    h.db.transaction(() => rows.forEach((r, i) => ins.run(`${user}-r${i}`, user, r.card_id, r.rating, r.review_time, r.state_before, r.review_type, r.review_time)))();
    return rows.length;
}

beforeEach(() => {
    h.db = setupDb();
    h.handlers.clear();
    setOptimizerRunner((set, onProgress) => optimizeTrainingSet(set, onProgress));
});
afterEach(() => {
    setOptimizerRunner(null);
    setPersonalizedWeights(null);
});

describe('fsrs service', () => {
    it('builds the training set from the reviews table, per user', () => {
        const n = seed(30, 6);
        seed(10, 6, 'someone-else');
        const set = loadTrainingSet(U);
        expect(set.cardCount).toBe(30);
        expect(set.reviewCount).toBe(n);
    });

    it('reports what is missing for a small history and refuses to optimize it', async () => {
        seed(20, 4);
        const status = getPersonalizationStatus(U);
        expect(status.eligible).toBe(false);
        expect(status.reviewsNeeded).toBe(MIN_TRAINING_REVIEWS - status.reviewCount);
        const out = await optimizeForUser(U);
        expect(out.status).toBe('insufficient');
    });

    it('optimizes an eligible history, and a second call joins the running job', async () => {
        seed(200, 10);
        expect(getPersonalizationStatus(U).eligible).toBe(true);
        const a = vi.fn();
        const b = vi.fn();
        const p1 = optimizeForUser(U, a);
        const p2 = optimizeForUser(U, b);
        const [o1, o2] = await Promise.all([p1, p2]);
        expect(o1).toBe(o2);
        expect(o1.status).toBe('adopted');
        expect(a).toHaveBeenCalledWith(expect.objectContaining({ phase: 'preparing' }));
        expect(b).toHaveBeenCalledWith(expect.objectContaining({ phase: 'done', fraction: 1 }));
    }, 60_000);
});

describe('fsrs IPC', () => {
    beforeEach(() => setupFsrsHandlers());

    it('fsrs:status validates the user id and returns eligibility', () => {
        seed(10, 5);
        expect(() => h.handlers.get('fsrs:status')!({}, '')).toThrow();
        const s = h.handlers.get('fsrs:status')!({}, U) as { eligible: boolean; cardCount: number };
        expect(s).toMatchObject({ eligible: false, cardCount: 10 });
    });

    it('fsrs:optimize streams progress to the asking window', async () => {
        seed(200, 10);
        const sent: [string, unknown][] = [];
        const sender = { send: (ch: string, p: unknown) => sent.push([ch, p]), isDestroyed: () => false };
        const out = await (h.handlers.get('fsrs:optimize')!({ sender }, U) as Promise<{ status: string; w: number[] }>);
        expect(out.status).toBe('adopted');
        expect(out.w).toHaveLength(21);
        expect(sent.length).toBeGreaterThan(2);
        expect(sent.every(([ch]) => ch === 'fsrs:progress')).toBe(true);
    }, 60_000);

    it('fsrs:setActiveWeights mirrors weights into the main-process scheduler; junk means defaults', () => {
        const w = Array.from({ length: 21 }, (_, i) => 0.1 + i / 100);
        expect(h.handlers.get('fsrs:setActiveWeights')!({}, w)).toBe(true);
        expect(getPersonalizedWeights()).toEqual(w);
        expect(h.handlers.get('fsrs:setActiveWeights')!({}, [1, 2])).toBe(false);
        expect(getPersonalizedWeights()).toBeNull();
    });
});
