import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// SEKEL-159: the "SM-2" deck mode was a single Next button that rated every
// card Good through FSRS. It is retired: existing decks convert to FSRS (card
// state untouched), new / updated / imported / pulled decks are always FSRS,
// and affected users get a one-time notice.

let testDb: Database.Database;

vi.mock('../main/db/index', () => ({
    getDb: () => testDb,
    initDatabase: vi.fn(),
}));
vi.mock('../main/backup/deletionLog', () => ({
    logDeckDeletion: vi.fn(),
    logNoteDeletion: vi.fn(),
}));

import {
    createDeck,
    updateDeck,
    fetchDeck,
    fetchFsrsGradingNotice,
    clearFsrsGradingNotice,
} from '../main/db/service';
import { applyRemoteRow } from '../main/sync/codec';

const CONVERSION = MIGRATIONS.findIndex((m) => m.includes("'fsrs_grading_notice:'"));

function migrate(db: Database.Database, upTo = MIGRATIONS.length): void {
    db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)');
    const { v } = db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number | null };
    for (let i = v ?? 0; i < upTo; i++) {
        db.exec(MIGRATIONS[i]);
        db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(i + 1);
    }
}

function freshDb(upTo?: number): Database.Database {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, upTo);
    return db;
}

const OLD = '2026-01-01T00:00:00.000Z';

function insertDeck(db: Database.Database, id: string, userId: string, algorithm: string): void {
    db.prepare(`
        INSERT INTO decks (id, user_id, name, description, algorithm, created_at, updated_at)
        VALUES (?, ?, ?, NULL, ?, ?, ?)
    `).run(id, userId, id, algorithm, OLD, OLD);
}

afterEach(() => testDb?.close());

describe('SM-2 → FSRS migration', () => {
    it('is registered', () => {
        expect(CONVERSION).toBeGreaterThan(0);
    });

    it('converts sm2 decks to fsrs, keeps card state, and flags only affected users', () => {
        testDb = freshDb(CONVERSION);
        insertDeck(testDb, 'd-sm2', 'user-a', 'sm2');
        insertDeck(testDb, 'd-fsrs-a', 'user-a', 'fsrs');
        insertDeck(testDb, 'd-fsrs-b', 'user-b', 'fsrs');
        testDb.prepare(`INSERT INTO note_types (id, user_id, name, fields, card_templates, created_at, updated_at)
                        VALUES ('nt', 'user-a', 'Basic', '[]', '[]', ?, ?)`).run(OLD, OLD);
        testDb.prepare(`INSERT INTO notes (id, user_id, deck_id, note_type_id, fields, tags, created_at, updated_at)
                        VALUES ('n', 'user-a', 'd-sm2', 'nt', '{}', '[]', ?, ?)`).run(OLD, OLD);
        testDb.prepare(`INSERT INTO cards (id, user_id, note_id, template_index, state, due, stability, difficulty,
                            elapsed_days, scheduled_days, reps, lapses, last_review, created_at, updated_at)
                        VALUES ('c', 'user-a', 'n', 0, 'review', ?, 12.5, 4.2, 3, 12, 7, 1, ?, ?, ?)`).run(OLD, OLD, OLD, OLD);
        const cardBefore = testDb.prepare('SELECT * FROM cards WHERE id = ?').get('c');

        migrate(testDb, CONVERSION + 1);

        const decks = testDb.prepare('SELECT id, algorithm, updated_at FROM decks ORDER BY id').all() as Array<{ id: string; algorithm: string; updated_at: string }>;
        expect(decks.map((d) => [d.id, d.algorithm])).toEqual([
            ['d-fsrs-a', 'fsrs'], ['d-fsrs-b', 'fsrs'], ['d-sm2', 'fsrs'],
        ]);
        // Bumped so the conversion wins over the cloud copy; untouched decks keep theirs.
        expect(decks.find((d) => d.id === 'd-sm2')!.updated_at > OLD).toBe(true);
        expect(decks.find((d) => d.id === 'd-fsrs-a')!.updated_at).toBe(OLD);

        expect(testDb.prepare('SELECT * FROM cards WHERE id = ?').get('c')).toEqual(cardBefore);

        const flagged = testDb.prepare("SELECT key FROM sync_metadata WHERE key LIKE 'fsrs_grading_notice:%'").all();
        expect(flagged).toEqual([{ key: 'fsrs_grading_notice:user-a' }]);
    });

    it('queues converted decks for cloud push when sync capture is on', () => {
        testDb = freshDb(CONVERSION);
        insertDeck(testDb, 'd-sm2', 'user-a', 'sm2');
        testDb.prepare('UPDATE sync_state SET capture = 1 WHERE id = 1').run();
        testDb.prepare('DELETE FROM sync_outbox').run();

        migrate(testDb);

        expect(testDb.prepare("SELECT table_name, row_id, op FROM sync_outbox").all())
            .toEqual([{ table_name: 'decks', row_id: 'd-sm2', op: 'upsert' }]);
    });
});

describe('FSRS-only deck writes', () => {
    beforeEach(() => {
        testDb = freshDb();
    });

    it('createDeck and updateDeck never store sm2', () => {
        const deck = createDeck({ user_id: 'user-a', name: 'D', description: null, algorithm: 'sm2', parent_id: null, anki_id: null });
        expect(deck.algorithm).toBe('fsrs');
        const updated = updateDeck(deck.id, { algorithm: 'sm2' });
        expect(updated.algorithm).toBe('fsrs');
    });

    it('a pulled deck from an older client flagged sm2 is stored as fsrs', () => {
        applyRemoteRow(testDb, 'decks', {
            id: '00000000-0000-4000-8000-000000000001', name: 'Pulled', description: null,
            created_at: OLD, updated_at: OLD, algorithm: 'sm2', parent_id: null, anki_id: null, anki_meta: null,
            deleted_at: null,
        }, 'user-a', '/tmp/media');
        expect(fetchDeck('00000000-0000-4000-8000-000000000001')!.algorithm).toBe('fsrs');
    });

    it('the notice flag is per user and clears once acknowledged', () => {
        testDb.prepare("INSERT INTO sync_metadata (key, value) VALUES ('fsrs_grading_notice:user-a', 'x')").run();
        expect(fetchFsrsGradingNotice('user-a')).toBe(true);
        expect(fetchFsrsGradingNotice('user-b')).toBe(false);
        clearFsrsGradingNotice('user-a');
        expect(fetchFsrsGradingNotice('user-a')).toBe(false);
    });
});
