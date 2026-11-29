import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// SEKEL-165: curated drafts — batch save / reject / accept, and the source
// columns travelling from draft to note (and through sync). DB-backed, on the
// real migrations.

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('../main/backup/deletionLog', () => ({
    logDeckDeletion: vi.fn(),
    logNoteDeletion: vi.fn(),
    logAllNotesInDeckDeletion: vi.fn(),
    logAllDecksDeletion: vi.fn(),
}));

import { createDeck, fetchDrafts, saveDraft } from '../main/db/service';
import { acceptDrafts, deleteDrafts, fetchNoteSource, saveDrafts, ACCEPTED_DRAFT_TAGS } from '../main/db/draftService';
import { applyRemoteRow, serializeEntry } from '../main/sync/codec';
import { sanitizeDraftInserts } from '../ipc/validation';

const U = 'u1';
const OTHER = 'u2';

function setupDb(upTo = MIGRATIONS.length): Database.Database {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = OFF');
    d.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)');
    for (let i = 0; i < upTo; i++) {
        d.exec(MIGRATIONS[i]);
        d.prepare('INSERT INTO schema_version (version) VALUES (?)').run(i + 1);
    }
    return d;
}

const columns = (table: string) =>
    (h.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

const SRC = {
    source_doc_name: 'endocrine.md',
    source_ref: JSON.stringify({ chunk: 3, start: 10, end: 90 }),
    source_excerpt: 'Insulin is secreted by beta cells.',
};

beforeEach(() => {
    h.db = setupDb();
});

describe('migration 29: source columns', () => {
    it('adds nullable source columns to notes and card_drafts (and format to drafts)', () => {
        expect(columns('notes')).toEqual(expect.arrayContaining(['source_doc_name', 'source_ref', 'source_excerpt']));
        expect(columns('card_drafts')).toEqual(expect.arrayContaining(['format', 'source_doc_name', 'source_ref', 'source_excerpt']));
    });

    it('keeps existing drafts and notes, with NULL sources', () => {
        h.db = setupDb(MIGRATIONS.length - 1);
        h.db.prepare("INSERT INTO card_drafts (id, user_id, front, back, created_at) VALUES ('old', ?, 'Q', 'A', '2026-01-01')").run(U);
        h.db.exec(MIGRATIONS[MIGRATIONS.length - 1]);
        expect(h.db.prepare('SELECT front, format, source_doc_name FROM card_drafts WHERE id = ?').get('old'))
            .toEqual({ front: 'Q', format: null, source_doc_name: null });
    });
});

describe('saveDrafts', () => {
    it('saves a run in order, with format and source', () => {
        const saved = saveDrafts(U, [
            { front: 'Q1', back: 'A1', format: 'cloze', ...SRC },
            { front: 'Q2', back: 'A2' },
            { front: 'Q3', back: 'A3' },
        ]);
        expect(saved).toHaveLength(3);
        expect(saved[0]).toMatchObject({ format: 'cloze', ...SRC });
        // Distinct creation times keep the run's order (newest first in the list).
        expect(fetchDrafts(U).map((d) => d.front)).toEqual(['Q3', 'Q2', 'Q1']);
    });

    it('restores a rejected draft with its id and creation time (undo)', () => {
        const [d] = saveDrafts(U, [{ front: 'Q', back: 'A', ...SRC }]);
        deleteDrafts(U, [d.id]);
        expect(fetchDrafts(U)).toHaveLength(0);
        saveDrafts(U, [{ ...SRC, id: d.id, created_at: d.created_at, front: 'Q', back: 'A' }]);
        expect(fetchDrafts(U)).toEqual([expect.objectContaining({ id: d.id, created_at: d.created_at, ...SRC })]);
    });

    it('has no cap', () => {
        saveDrafts(U, Array.from({ length: 60 }, (_, i) => ({ front: `Q${i}`, back: 'A' })));
        expect(fetchDrafts(U)).toHaveLength(60);
    });
});

describe('deleteDrafts', () => {
    it("only deletes the caller's drafts", () => {
        const mine = saveDraft(U, { front: 'Q', back: 'A' });
        const theirs = saveDraft(OTHER, { front: 'Q', back: 'A' });
        expect(deleteDrafts(U, [mine.id, theirs.id])).toBe(1);
        expect(fetchDrafts(OTHER)).toHaveLength(1);
    });
});

describe('acceptDrafts', () => {
    const deck = () => createDeck({ user_id: U, name: 'SEKEL-165 demo', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null });

    it('creates one new card per draft with format and source, then deletes the drafts', () => {
        const d = deck();
        const drafts = saveDrafts(U, [
            { front: '{{c1::Insulin}} lowers glucose', back: 'Insulin', format: 'cloze', ...SRC },
            { front: 'Q2', back: 'A2' },
        ]);
        const result = acceptDrafts(U, drafts.map((x) => x.id), d.id);
        expect(result.accepted).toBe(2);
        expect(result.cardIds).toHaveLength(2);
        expect(fetchDrafts(U)).toHaveLength(0);

        const notes = h.db.prepare('SELECT * FROM notes WHERE deck_id = ? ORDER BY created_at').all(d.id) as Record<string, unknown>[];
        expect(notes).toHaveLength(2);
        const cloze = notes.find((n) => String(n.fields).includes('Insulin'))!;
        expect(cloze).toMatchObject({ format: 'cloze', ...SRC });
        expect(JSON.parse(String(cloze.tags))).toEqual(ACCEPTED_DRAFT_TAGS);
        expect(JSON.parse(String(cloze.fields))).toEqual({ Front: '{{c1::Insulin}} lowers glucose', Back: 'Insulin' });

        const cards = h.db.prepare('SELECT state FROM cards WHERE id IN (?, ?)').all(...result.cardIds) as { state: string }[];
        expect(cards.map((c) => c.state)).toEqual(['new', 'new']);
        // A Basic note type was created for the user.
        expect(h.db.prepare("SELECT COUNT(*) AS n FROM note_types WHERE user_id = ? AND name = 'Basic'").get(U)).toEqual({ n: 1 });
    });

    it("refuses another user's deck and skips another user's drafts", () => {
        const theirDeck = createDeck({ user_id: OTHER, name: 'x', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null });
        const mine = saveDraft(U, { front: 'Q', back: 'A' });
        expect(() => acceptDrafts(U, [mine.id], theirDeck.id)).toThrow(/deck not found/);
        const d = deck();
        const theirs = saveDraft(OTHER, { front: 'Q', back: 'A' });
        expect(acceptDrafts(U, [theirs.id], d.id).accepted).toBe(0);
        expect(fetchDrafts(OTHER)).toHaveLength(1);
    });

    it('fetchNoteSource returns the link, or null for a card without one', () => {
        const d = deck();
        const [a, b] = saveDrafts(U, [{ front: 'Q1', back: 'A1', ...SRC }, { front: 'Q2', back: 'A2' }]);
        acceptDrafts(U, [a.id, b.id], d.id);
        const rows = h.db.prepare('SELECT id, fields FROM notes').all() as { id: string; fields: string }[];
        const withSrc = rows.find((r) => r.fields.includes('Q1'))!;
        const without = rows.find((r) => r.fields.includes('Q2'))!;
        expect(fetchNoteSource(withSrc.id)).toEqual(SRC);
        expect(fetchNoteSource(without.id)).toBeNull();
        expect(fetchNoteSource('missing')).toBeNull();
    });
});

describe('sync carries the source columns', () => {
    it('serializes them and applies NULLs from an older app version as NULL', () => {
        const d = createDeck({ user_id: U, name: 'D', description: null, algorithm: 'fsrs', parent_id: null, anki_id: null });
        const [draft] = saveDrafts(U, [{ front: 'Q', back: 'A', format: 'cloze', ...SRC }]);
        const dPart = serializeEntry(h.db, { table_name: 'card_drafts', row_id: draft.id, op: 'upsert', changed_at: draft.created_at }, U);
        expect(dPart!.value).toMatchObject({ format: 'cloze', ...SRC });

        acceptDrafts(U, [draft.id], d.id);
        const note = h.db.prepare('SELECT id FROM notes').get() as { id: string };
        const nPart = serializeEntry(h.db, { table_name: 'notes', row_id: note.id, op: 'upsert', changed_at: new Date().toISOString() }, U);
        expect(nPart!.value).toMatchObject(SRC);

        applyRemoteRow(h.db, 'notes', { ...nPart!.value, id: 'pulled', source_doc_name: null, source_ref: null, source_excerpt: null, deleted_at: null }, U, '/media');
        expect(fetchNoteSource('pulled')).toBeNull();
    });
});

describe('IPC draft validation', () => {
    it('keeps known fields, caps the excerpt and rejects bad shapes', () => {
        const [clean] = sanitizeDraftInserts('t', [{ front: 'Q', back: 'A', format: 'cloze', source_excerpt: 'x'.repeat(900), evil: 1 }]);
        expect(clean.source_excerpt).toHaveLength(600);
        expect(clean).not.toHaveProperty('evil');
        expect(() => sanitizeDraftInserts('t', [{ front: 'Q' }])).toThrow(/front and back/);
        expect(() => sanitizeDraftInserts('t', [{ front: 'Q', back: 'A', format: 'essay' }])).toThrow(/format/);
        expect(() => sanitizeDraftInserts('t', [{ front: 'Q', back: 'A', source_ref: '{oops' }])).toThrow(/JSON/);
        expect(() => sanitizeDraftInserts('t', 'nope')).toThrow(/array/);
    });
});
