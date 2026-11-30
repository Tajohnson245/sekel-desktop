import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// SEKEL-168: the reviews.confidence column, written with the review, removed
// with it by Undo, and read back by the calibration query.

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('../main/backup/deletionLog', () => ({
    logDeckDeletion: vi.fn(),
    logNoteDeletion: vi.fn(),
    logAllNotesInDeckDeletion: vi.fn(),
    logAllDecksDeletion: vi.fn(),
}));

import { createDeck, recordReview, undoReview } from '../main/db/service';
import { fetchConfidenceCalibration } from '../main/db/retentionService';
import { validate, insertReviewRules } from '../ipc/validation';
import { SYNC_TABLES } from '../main/sync/tables';

const U = 'u1';
const TS = '2026-01-01T00:00:00.000Z';

// The confidence migration's position (later migrations follow it).
const CONFIDENCE_MIGRATION = MIGRATIONS.findIndex((m) => m.includes('ADD COLUMN confidence'));

function setupDb(upTo = MIGRATIONS.length): Database.Database {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = OFF');
    for (let i = 0; i < upTo; i++) d.exec(MIGRATIONS[i]);
    return d;
}

let seq = 0;
function addCard(deckId: string): string {
    const n = `n${++seq}`;
    const c = `c${seq}`;
    h.db.prepare(`INSERT INTO notes (id, user_id, deck_id, note_type_id, fields, created_at, updated_at)
                  VALUES (?, ?, ?, 'nt', '{"Front":"Q"}', ?, ?)`).run(n, U, deckId, TS, TS);
    h.db.prepare(`INSERT INTO cards (id, user_id, note_id, state, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses,
                                     last_review, created_at, updated_at)
                  VALUES (?, ?, ?, 'review', ?, 10, 5, 8, 10, 3, 0, ?, ?, ?)`)
        .run(c, U, n, TS, TS, TS, TS);
    return c;
}

function review(cardId: string, deckId: string, extra: Record<string, unknown> = {}) {
    return {
        user_id: U, card_id: cardId, rating: 'again' as const, session_id: 's1', deck_id: deckId, review_index: 1,
        state_before: 'review' as const, stability_before: 10, difficulty_before: 5,
        state_after: 'relearning' as const, stability_after: 2, difficulty_after: 6, scheduled_days: 0,
        review_duration_ms: 4000,
        ...extra,
    };
}

let deckId: string;
beforeEach(() => {
    h.db = setupDb();
    h.db.prepare(`INSERT INTO note_types (id, user_id, name, created_at, updated_at) VALUES ('nt', ?, 'Basic', ?, ?)`).run(U, TS, TS);
    deckId = createDeck({ user_id: U, name: 'D', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null }).id;
});
afterEach(() => h.db.close());

describe('reviews.confidence migration', () => {
    it('adds a nullable INTEGER column', () => {
        const before = setupDb(CONFIDENCE_MIGRATION);
        const colsBefore = before.prepare('PRAGMA table_info(reviews)').all() as { name: string }[];
        expect(colsBefore.map((c) => c.name)).not.toContain('confidence');
        before.close();

        const col = (h.db.prepare('PRAGMA table_info(reviews)').all() as { name: string; type: string; notnull: number; dflt_value: unknown }[])
            .find((c) => c.name === 'confidence');
        expect(col).toMatchObject({ type: 'INTEGER', notnull: 0, dflt_value: null });
    });

    it('keeps existing review rows (confidence NULL)', () => {
        const d = setupDb(CONFIDENCE_MIGRATION);
        d.prepare(`INSERT INTO reviews (id, user_id, card_id, rating, review_time, state_before, stability_before, difficulty_before,
                                        state_after, stability_after, difficulty_after, scheduled_days, created_at)
                   VALUES ('old', ?, 'c', 'good', ?, 'review', 1, 1, 'review', 1, 1, 1, ?)`).run(U, TS, TS);
        d.exec(MIGRATIONS[CONFIDENCE_MIGRATION]);
        expect(d.prepare("SELECT confidence FROM reviews WHERE id = 'old'").get()).toEqual({ confidence: null });
        d.close();
    });

    it('is part of the reviews sync spec', () => {
        const reviews = SYNC_TABLES.find((t) => t.name === 'reviews')!;
        expect(reviews.columns).toContainEqual({ name: 'confidence', type: 'int' });
    });
});

describe('recordReview with confidence', () => {
    it('stores sure / unsure, and NULL when not asked', () => {
        const a = addCard(deckId);
        const b = addCard(deckId);
        const c = addCard(deckId);
        const ra = recordReview(a, { state: 'relearning' }, review(a, deckId, { confidence: 1 })).review;
        const rb = recordReview(b, { state: 'review' }, review(b, deckId, { confidence: 0, rating: 'good' })).review;
        const rc = recordReview(c, { state: 'review' }, review(c, deckId, { rating: 'good' })).review;
        expect(ra.confidence).toBe(1);
        expect(rb.confidence).toBe(0);
        expect(rc.confidence).toBeNull();
    });

    it('Undo removes the review row together with its confidence', () => {
        const a = addCard(deckId);
        const { review: r } = recordReview(a, { state: 'relearning' }, review(a, deckId, { confidence: 1 }));
        expect(fetchConfidenceCalibration(U, 30).tagged).toBe(1);

        undoReview(a, { state: 'review' }, r.id, U);
        expect(h.db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE id = ?').get(r.id)).toEqual({ n: 0 });
        expect(fetchConfidenceCalibration(U, 30).tagged).toBe(0);
    });
});

describe('insertReviewRules: confidence', () => {
    const base = review('c1', 'd1');
    it('accepts 0, 1, null and absent', () => {
        for (const v of [0, 1, null, undefined]) {
            expect(() => validate('db:recordReview', { ...base, confidence: v }, insertReviewRules)).not.toThrow();
        }
    });
    it('rejects anything else', () => {
        for (const v of [2, -1, 0.5, '1', true]) {
            expect(() => validate('db:recordReview', { ...base, confidence: v }, insertReviewRules)).toThrow(/confidence/);
        }
    });
});

describe('fetchConfidenceCalibration', () => {
    let rseq = 0;
    function addReview(time: Date, rating: string, confidence: number | null, user = U) {
        h.db.prepare(`INSERT INTO reviews (id, user_id, card_id, rating, review_time, state_before, stability_before, difficulty_before,
                                           state_after, stability_after, difficulty_after, scheduled_days, confidence, created_at)
                      VALUES (?, ?, 'c', ?, ?, 'review', 5, 5, 'review', 5, 5, 1, ?, ?)`)
            .run(`r${++rseq}`, user, rating, time.toISOString(), confidence, TS);
    }
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

    it('summarizes tagged reviews in the window for this user only', () => {
        for (let i = 0; i < 18; i++) addReview(daysAgo(1), 'good', 1);
        for (let i = 0; i < 2; i++) addReview(daysAgo(2), 'again', 1);
        for (let i = 0; i < 5; i++) addReview(daysAgo(3), i < 3 ? 'again' : 'hard', 0);
        addReview(daysAgo(3), 'again', null);         // untagged: ignored
        addReview(daysAgo(60), 'again', 1);           // outside 30 days
        addReview(daysAgo(1), 'again', 1, 'someone'); // another user

        const s30 = fetchConfidenceCalibration(U, 30);
        expect(s30.tagged).toBe(25);
        expect(s30.sure).toEqual({ total: 20, correct: 18, rate: 90 });
        expect(s30.unsure).toEqual({ total: 5, correct: 2, rate: 40 });
        expect(s30.confidentMisses).toBe(2);
        expect(s30.verdict).toBe('well_calibrated');

        const s90 = fetchConfidenceCalibration(U, 90);
        expect(s90.tagged).toBe(26);
        expect(s90.confidentMisses).toBe(3);
    });
});
