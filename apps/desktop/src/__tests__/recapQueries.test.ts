import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// DB-backed checks for the two queries behind the session recap (SEKEL-161):
// the misses pass reads cards by id, and "due tomorrow" counts a due window.

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('../main/backup/deletionLog', () => ({
    logDeckDeletion: vi.fn(),
    logNoteDeletion: vi.fn(),
    logAllNotesInDeckDeletion: vi.fn(),
    logAllDecksDeletion: vi.fn(),
}));

import { createDeck, fetchCardsByIds, countDueInWindow } from '../main/db/service';

const U = 'u1';
const OTHER = 'u2';
const TS = '2026-01-01T00:00:00.000Z';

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

const newDeck = (name: string, userId = U) =>
    createDeck({ user_id: userId, name, description: null, algorithm: 'fsrs', parent_id: null, anki_id: null });

let seq = 0;
function addCard(deckId: string, state: string, due: string, userId = U, id?: string): string {
    const n = `n${++seq}`;
    const c = id ?? `c${seq}`;
    h.db.prepare(`INSERT INTO notes (id, user_id, deck_id, note_type_id, fields, created_at, updated_at)
                  VALUES (?, ?, ?, 'nt', '{"Front":"Q"}', ?, ?)`).run(n, userId, deckId, TS, TS);
    h.db.prepare(`INSERT INTO cards (id, user_id, note_id, state, due, stability, difficulty, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, 5, 5, ?, ?)`).run(c, userId, n, state, due, TS, TS);
    return c;
}

beforeEach(() => {
    h.db = setupDb();
    h.db.prepare(`INSERT INTO note_types (id, user_id, name, created_at, updated_at) VALUES ('nt', ?, 'Basic', ?, ?)`).run(U, TS, TS);
});

afterEach(() => {
    h.db.close();
});

describe('fetchCardsByIds', () => {
    it('returns the user\'s cards with notes, in the order asked, dropping unknown and foreign ids', () => {
        const deck = newDeck('A');
        const foreignDeck = newDeck('B', OTHER);
        addCard(deck.id, 'relearning', '2026-03-10T12:10:00.000Z', U, 'x');
        addCard(deck.id, 'learning', '2026-03-10T12:01:00.000Z', U, 'y');
        addCard(foreignDeck.id, 'review', '2026-03-10T00:00:00.000Z', OTHER, 'z');

        const cards = fetchCardsByIds(U, ['y', 'ghost', 'z', 'x', 'y']);
        expect(cards.map((c) => c.id)).toEqual(['y', 'x']);
        expect(cards[0].note.deck_id).toBe(deck.id);
        expect(cards[0].state).toBe('learning');
    });

    it('returns nothing for an empty list', () => {
        expect(fetchCardsByIds(U, [])).toEqual([]);
    });
});

describe('countDueInWindow', () => {
    const FROM = '2026-03-11T05:00:00.000Z';
    const TO = '2026-03-12T05:00:00.000Z';

    it('counts introduced cards due inside [from, to) — not new cards, not today, not the day after', () => {
        const a = newDeck('A');
        addCard(a.id, 'review', '2026-03-11T05:00:00.000Z');     // at from → in
        addCard(a.id, 'review', '2026-03-11T18:00:00.000Z');     // in
        addCard(a.id, 'relearning', '2026-03-11T09:00:00.000Z'); // in
        addCard(a.id, 'review', '2026-03-12T05:00:00.000Z');     // at to → out
        addCard(a.id, 'review', '2026-03-10T12:00:00.000Z');     // due today → out
        addCard(a.id, 'new', '2026-03-11T10:00:00.000Z');        // new → out
        expect(countDueInWindow(U, null, FROM, TO)).toBe(3);
    });

    it('respects the deck scope and the owner', () => {
        const a = newDeck('A');
        const b = newDeck('B');
        const foreign = newDeck('F', OTHER);
        addCard(a.id, 'review', '2026-03-11T10:00:00.000Z');
        addCard(b.id, 'review', '2026-03-11T10:00:00.000Z');
        addCard(b.id, 'review', '2026-03-11T11:00:00.000Z');
        addCard(foreign.id, 'review', '2026-03-11T10:00:00.000Z', OTHER);

        expect(countDueInWindow(U, [a.id], FROM, TO)).toBe(1);
        expect(countDueInWindow(U, [b.id], FROM, TO)).toBe(2);
        expect(countDueInWindow(U, null, FROM, TO)).toBe(3);
        expect(countDueInWindow(U, [], FROM, TO)).toBe(0);
    });
});
