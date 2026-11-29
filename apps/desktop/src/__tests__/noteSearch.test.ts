import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// SEKEL-164: palette card-text search — capped LIKE over the user's notes.

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));

import { searchNotes, buildSnippet, escapeLike, toPlainText, NOTE_SEARCH_LIMIT } from '../main/db/noteSearch';

const U = 'u1';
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

function addDeck(id: string, name: string, userId = U) {
    h.db.prepare(`INSERT INTO decks (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(id, userId, name, TS, TS);
}

let seq = 0;
function addNote(deckId: string, fields: Record<string, string>, opts: { userId?: string; updated?: string } = {}) {
    const id = `n${++seq}`;
    h.db.prepare(`INSERT INTO notes (id, user_id, deck_id, note_type_id, fields, created_at, updated_at)
                  VALUES (?, ?, ?, 'nt', ?, ?, ?)`).run(id, opts.userId ?? U, deckId, JSON.stringify(fields), TS, opts.updated ?? TS);
    return id;
}

beforeEach(() => {
    h.db = setupDb();
    addDeck('d1', 'Cardiology');
    addDeck('d2', 'Renal');
});
afterEach(() => h.db.close());

describe('searchNotes', () => {
    it('finds notes by field text (case-insensitive) across decks, with deck and snippet', () => {
        const a = addNote('d1', { Front: 'What does <b>digoxin</b> inhibit?', Back: 'Na/K ATPase' });
        addNote('d2', { Front: 'Loop diuretics', Back: 'Furosemide' });
        const hits = searchNotes(U, 'DIGOXIN');
        expect(hits).toEqual([{ noteId: a, deckId: 'd1', deckName: 'Cardiology', snippet: 'What does digoxin inhibit?' }]);
        expect(searchNotes(U, 'furosemide')[0].deckName).toBe('Renal');
    });

    it("never returns another user's notes", () => {
        addNote('d1', { Front: 'secret digoxin' }, { userId: 'other' });
        expect(searchNotes(U, 'digoxin')).toEqual([]);
    });

    it('treats % and _ literally', () => {
        addNote('d1', { Front: 'EF below 40% means HFrEF' });
        addNote('d1', { Front: 'plain text' });
        expect(searchNotes(U, '40%')).toHaveLength(1);
        expect(searchNotes(U, '0%')).toHaveLength(1);
        expect(searchNotes(U, '%%')).toHaveLength(0);
        expect(searchNotes(U, '_t')).toHaveLength(0);
    });

    it('drops hits that only match markup, not visible text', () => {
        addNote('d1', { Front: '<span class="highlight">beta blockers</span>' });
        expect(searchNotes(U, 'highlight')).toEqual([]);
        expect(searchNotes(U, 'beta')).toHaveLength(1);
    });

    it('caps results at 20, newest edits first, and ignores 1-char queries', () => {
        for (let i = 0; i < 30; i++) addNote('d1', { Front: `atrial card ${i}` }, { updated: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` });
        const hits = searchNotes(U, 'atrial');
        expect(hits).toHaveLength(NOTE_SEARCH_LIMIT);
        expect(hits[0].snippet).toBe('atrial card 29');
        expect(searchNotes(U, 'a')).toEqual([]);
        expect(searchNotes('', 'atrial')).toEqual([]);
    });
});

describe('snippet helpers', () => {
    it('escapes LIKE wildcards', () => {
        expect(escapeLike('50%_a\\b')).toBe('50\\%\\_a\\\\b');
    });

    it('converts HTML and cloze markup to plain text', () => {
        expect(toPlainText('<p>A&nbsp;&amp; B</p><div>{{c1::C::hint}}</div>')).toBe('A & B C');
    });

    it('trims long fields around the match', () => {
        const long = `${'x '.repeat(80)}needle${' y'.repeat(80)}`;
        const s = buildSnippet(JSON.stringify({ Front: long }), 'needle', 40)!;
        expect(s).toContain('needle');
        expect(s.startsWith('…')).toBe(true);
        expect(s.endsWith('…')).toBe(true);
        expect(s.length).toBeLessThanOrEqual(42);
    });
});
