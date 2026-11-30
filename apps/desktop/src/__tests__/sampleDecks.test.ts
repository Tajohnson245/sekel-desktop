import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';
import {
    SAMPLE_DECKS,
    findSampleDeck,
    localizeSampleDeck,
    sampleDeckForExam,
    validateSampleDeck,
    type SampleDeck,
} from '../lib/sampleDecks';

// SEKEL-166: bundled sample decks — JSON validity (fields, no duplicates,
// translations complete) and insertion through the normal deck/note services.

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('../main/backup/deletionLog', () => ({
    logDeckDeletion: vi.fn(),
    logNoteDeletion: vi.fn(),
    logAllNotesInDeckDeletion: vi.fn(),
    logAllDecksDeletion: vi.fn(),
}));

import { insertSampleDeck } from '../main/db/sampleDeckService';

const U = 'u1';

function setupDb(): Database.Database {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = OFF');
    d.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)');
    MIGRATIONS.forEach((m, i) => {
        d.exec(m);
        d.prepare('INSERT INTO schema_version (version) VALUES (?)').run(i + 1);
    });
    return d;
}

beforeEach(() => {
    h.db = setupDb();
});

describe('sample deck JSON', () => {
    it.each(SAMPLE_DECKS.map((d) => [d.id, d] as const))('%s is valid', (_id, deck) => {
        expect(validateSampleDeck(deck)).toEqual([]);
    });

    it('has unique ids', () => {
        const ids = SAMPLE_DECKS.map((d) => d.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('USMLE Step 1 has ~12 cards; How SEKEL works has 8 in all five languages', () => {
        expect(findSampleDeck('usmle-step1')!.locales.en.cards).toHaveLength(12);
        const how = findSampleDeck('how-sekel-works')!;
        expect(Object.keys(how.locales).sort()).toEqual(['de', 'en', 'es', 'fr', 'zh']);
        for (const loc of Object.values(how.locales)) expect(loc.cards).toHaveLength(8);
    });

    it('the validator catches missing fields and duplicates', () => {
        const bad: SampleDeck = {
            id: 'Bad Id',
            version: 0,
            examKeys: [],
            tags: [],
            locales: {
                en: { name: '', description: 'd', cards: [{ front: 'Q', back: 'A' }, { front: ' q ', back: '' }] },
                de: { name: 'n', description: 'd', cards: [{ front: 'F', back: 'A' }] },
            },
        };
        expect(validateSampleDeck(bad)).toEqual(expect.arrayContaining([
            'id', 'version', 'tags', 'en.name', 'en.cards[1].back', 'en.cards[1].duplicate', 'de.cards.length',
        ]));
    });
});

describe('choosing and localizing', () => {
    it('Step 1 gets its own deck; other exams and no exam get How SEKEL works', () => {
        expect(sampleDeckForExam('step1').id).toBe('usmle-step1');
        expect(sampleDeckForExam('step2ck').id).toBe('how-sekel-works');
        expect(sampleDeckForExam(null).id).toBe('how-sekel-works');
    });

    it('falls back to English for a missing translation', () => {
        const how = findSampleDeck('how-sekel-works')!;
        expect(localizeSampleDeck(how, 'de-DE').name).toBe(how.locales.de.name);
        expect(localizeSampleDeck(findSampleDeck('usmle-step1')!, 'fr').name).toBe('Sample: USMLE Step 1 starter');
        expect(localizeSampleDeck(how, undefined).name).toBe(how.locales.en.name);
    });
});

describe('insertSampleDeck', () => {
    it('creates the deck with one new, due Basic card per entry, in order', () => {
        const res = insertSampleDeck(U, 'usmle-step1', 'en');
        expect(res.cardCount).toBe(12);
        const deck = h.db.prepare('SELECT * FROM decks WHERE id = ?').get(res.deckId) as { name: string; user_id: string; algorithm: string };
        expect(deck).toMatchObject({ name: 'Sample: USMLE Step 1 starter', user_id: U, algorithm: 'fsrs' });

        const rows = h.db.prepare(`
            SELECT n.fields, n.tags, nt.name AS note_type, c.state, c.due
            FROM cards c JOIN notes n ON n.id = c.note_id JOIN note_types nt ON nt.id = n.note_type_id
            WHERE n.deck_id = ? ORDER BY c.due ASC
        `).all(res.deckId) as { fields: string; tags: string; note_type: string; state: string; due: string }[];
        expect(rows).toHaveLength(12);
        expect(rows.every((r) => r.state === 'new' && r.note_type === 'Basic')).toBe(true);
        expect(rows.every((r) => Date.parse(r.due) <= Date.now())).toBe(true);
        const expected = findSampleDeck('usmle-step1')!.locales.en.cards;
        expect(rows.map((r) => JSON.parse(r.fields).Front)).toEqual(expected.map((c) => c.front));
        expect(JSON.parse(rows[0].fields).Back).toBe(expected[0].back);
        expect(JSON.parse(rows[0].tags)).toEqual(['sekel-sample', 'usmle-step1']);
    });

    it('uses the UI language when the deck is translated', () => {
        const res = insertSampleDeck(U, 'how-sekel-works', 'zh');
        expect(res.deckName).toBe('示例：SEKEL 使用入门');
        expect(res.cardCount).toBe(8);
    });

    it('reuses the user\'s Basic note type and rejects unknown decks', () => {
        insertSampleDeck(U, 'how-sekel-works', 'en');
        insertSampleDeck(U, 'usmle-step1', 'en');
        expect((h.db.prepare("SELECT COUNT(*) AS n FROM note_types WHERE user_id = ? AND name = 'Basic'").get(U) as { n: number }).n).toBe(1);
        expect(() => insertSampleDeck(U, 'nope', 'en')).toThrow(/unknown sample deck/);
        expect((h.db.prepare('SELECT COUNT(*) AS n FROM decks').get() as { n: number }).n).toBe(2);
    });
});
