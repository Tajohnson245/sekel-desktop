import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// SEKEL-163: SQLite side of true retention, the due forecast and the workload
// preview, on the real migrations.

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('../main/backup/deletionLog', () => ({
    logDeckDeletion: vi.fn(),
    logNoteDeletion: vi.fn(),
    logAllNotesInDeckDeletion: vi.fn(),
    logAllDecksDeletion: vi.fn(),
}));

import { createDeck, fetchRetentionByMaturity } from '../main/db/service';
import { fetchDueForecast, fetchTrueRetention, simulateRetentionWorkload, clearWorkloadCache } from '../main/db/retentionService';

const U = 'u1';
const TS = '2026-01-01T00:00:00.000Z';
const DAY = 86_400_000;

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

let seq = 0;
function addCard(deckId: string, state: string, due: string, opts: { suspended?: number; buriedUntil?: string | null } = {}): string {
    const n = `n${++seq}`;
    const c = `c${seq}`;
    h.db.prepare(`INSERT INTO notes (id, user_id, deck_id, note_type_id, fields, created_at, updated_at)
                  VALUES (?, ?, ?, 'nt', '{"Front":"Q"}', ?, ?)`).run(n, U, deckId, TS, TS);
    h.db.prepare(`INSERT INTO cards (id, user_id, note_id, state, due, stability, difficulty, elapsed_days, scheduled_days, reps,
                                     last_review, suspended, buried_until, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, 10, 5, 8, 10, 3, ?, ?, ?, ?, ?)`)
        .run(c, U, n, state, due, new Date(Date.now() - 8 * DAY).toISOString(), opts.suspended ?? 0, opts.buriedUntil ?? null, TS, TS);
    return c;
}

let rseq = 0;
function addReview(cardId: string, time: Date, rating: string, stateBefore = 'review', scheduledDays = 10) {
    h.db.prepare(`INSERT INTO reviews (id, user_id, card_id, rating, review_time, state_before, stability_before, difficulty_before,
                                       state_after, stability_after, difficulty_after, scheduled_days, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, 5, 5, 'review', 5, 5, ?, ?)`)
        .run(`r${++rseq}`, U, cardId, rating, time.toISOString(), stateBefore, scheduledDays, TS);
}

const dayAt = (offset: number, hour: number) => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate() + offset, hour);
};

let deckId: string;
beforeEach(() => {
    h.db = setupDb();
    h.db.prepare(`INSERT INTO note_types (id, user_id, name, created_at, updated_at) VALUES ('nt', ?, 'Basic', ?, ?)`).run(U, TS, TS);
    deckId = createDeck({ user_id: U, name: 'D', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null }).id;
    clearWorkloadCache();
});
afterEach(() => h.db.close());

describe('fetchDueForecast', () => {
    it('includes overdue on today, excludes suspended, honours buried and counts unseen', () => {
        addCard(deckId, 'review', dayAt(-5, 9).toISOString());                    // overdue
        addCard(deckId, 'review', dayAt(-5, 9).toISOString(), { suspended: 1 });  // suspended: out
        addCard(deckId, 'review', dayAt(-2, 9).toISOString(), { buriedUntil: dayAt(1, 4).toISOString() }); // back tomorrow
        addCard(deckId, 'review', dayAt(3, 9).toISOString());
        addCard(deckId, 'new', dayAt(0, 0).toISOString());
        addCard(deckId, 'new', dayAt(0, 0).toISOString(), { suspended: 1 });
        const f = fetchDueForecast(U, 30);
        expect(f.days).toHaveLength(30);
        expect(f.days[0].overdue).toBe(1);
        expect(f.days[0].due).toBe(0);
        expect(f.days[1].due).toBe(1);
        expect(f.days[3].due).toBe(1);
        expect(f.unseen).toBe(1);
    });
});

describe('fetchTrueRetention', () => {
    it('counts the first review-state review per card per day', () => {
        const a = addCard(deckId, 'review', TS);
        const b = addCard(deckId, 'review', TS);
        addReview(a, dayAt(-1, 9), 'again');
        addReview(a, dayAt(-1, 15), 'good');            // same day: ignored
        addReview(b, dayAt(-1, 9), 'good');
        addReview(b, dayAt(-2, 9), 'again', 'learning'); // learning: ignored
        const s = fetchTrueRetention(U, 6);
        expect(s.last30).toEqual({ passed: 1, total: 2, rate: 50 });
        expect(s.monthly).toHaveLength(6);
    });
});

describe('fetchRetentionByMaturity', () => {
    it('classifies a lapse by the interval it came from, not the reset interval', () => {
        const c = addCard(deckId, 'review', TS);
        addReview(c, dayAt(-60, 9), 'good', 'review', 30);   // sets a 30-day interval (outside window)
        addReview(c, dayAt(-2, 9), 'again', 'review', 0);    // mature lapse
        const r = fetchRetentionByMaturity(U, 30);
        expect(r.matureRetention).toBe(0);
        expect(r.youngRetention).toBeNull();
        expect(r.overallRetention).toBe(0);
    });
});

describe('simulateRetentionWorkload', () => {
    it('returns one result per retention, more reviews at a higher target, and skips suspended cards', () => {
        for (let i = 0; i < 40; i++) addCard(deckId, 'review', dayAt(i % 20, 9).toISOString());
        const [low, high] = simulateRetentionWorkload(U, [0.8, 0.95], { newPerDay: 0, days: 30 });
        expect(low.retention).toBe(0.8);
        expect(high.retention).toBe(0.95);
        expect(high.totalReviews).toBeGreaterThan(low.totalReviews);
        expect(low.cardsSimulated).toBe(40);

        clearWorkloadCache();
        addCard(deckId, 'review', dayAt(0, 9).toISOString(), { suspended: 1 });
        expect(simulateRetentionWorkload(U, [0.9], { newPerDay: 0 })[0].cardsSimulated).toBe(40);
    });
});
