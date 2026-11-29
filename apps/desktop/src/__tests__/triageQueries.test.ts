import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS } from '../main/db/migrations';

// SEKEL-162: suspended and buried cards stay out of every study queue and due
// count; triage writes never add review rows. DB-backed, on the real migrations.

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock('../main/db/index', () => ({ getDb: () => h.db, initDatabase: vi.fn() }));
vi.mock('../main/backup/deletionLog', () => ({
    logDeckDeletion: vi.fn(),
    logNoteDeletion: vi.fn(),
    logAllNotesInDeckDeletion: vi.fn(),
    logAllDecksDeletion: vi.fn(),
}));

import {
    createDeck, fetchDueCards, fetchDueCardsCrossDeck, fetchDeckStats, fetchAllDueCardsCount,
    fetchAllCardsForStudy, fetchCardsByIds, countDueInWindow, fetchAllCardsForDeck, recordReview,
} from '../main/db/service';
import { updateCardTriage, unsuspendDeck } from '../main/db/cardTriage';
import { getDeckUnseenCounts } from '../main/db/planService';
import { timeTravelPreview } from '../main/db/timeTravel';
import { applyRemoteRow, serializeEntry } from '../main/sync/codec';

const U = 'u1';
const TS = '2026-01-01T00:00:00.000Z';
const PAST = '2026-01-02T00:00:00.000Z';
const FUTURE = () => new Date(Date.now() + 6 * 3_600_000).toISOString();
const EXPIRED = () => new Date(Date.now() - 60_000).toISOString();

function migrate(d: Database.Database, upTo = MIGRATIONS.length) {
    d.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)');
    const { v } = d.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number | null };
    for (let i = v ?? 0; i < upTo; i++) {
        d.exec(MIGRATIONS[i]);
        d.prepare('INSERT INTO schema_version (version) VALUES (?)').run(i + 1);
    }
}

function setupDb(upTo?: number): Database.Database {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = OFF');
    migrate(d, upTo);
    return d;
}

const newDeck = (name: string) =>
    createDeck({ user_id: U, name, description: null, algorithm: 'fsrs', parent_id: null, anki_id: null });

let seq = 0;
function addCard(deckId: string, state: string, opts: { suspended?: number; buriedUntil?: string | null; due?: string; id?: string } = {}): string {
    const n = `n${++seq}`;
    const c = opts.id ?? `c${seq}`;
    h.db.prepare(`INSERT INTO notes (id, user_id, deck_id, note_type_id, fields, created_at, updated_at)
                  VALUES (?, ?, ?, 'nt', '{"Front":"Q"}', ?, ?)`).run(n, U, deckId, TS, TS);
    h.db.prepare(`INSERT INTO cards (id, user_id, note_id, state, due, stability, difficulty, suspended, buried_until, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, 5, 5, ?, ?, ?, ?)`)
        .run(c, U, n, state, opts.due ?? PAST, opts.suspended ?? 0, opts.buriedUntil ?? null, TS, TS);
    return c;
}

beforeEach(() => {
    h.db = setupDb();
    h.db.prepare(`INSERT INTO note_types (id, user_id, name, created_at, updated_at) VALUES ('nt', ?, 'Basic', ?, ?)`).run(U, TS, TS);
});

afterEach(() => h.db.close());

/** One deck with one active card per state plus suspended / buried / expired-bury copies. */
function seedMixedDeck() {
    const deck = newDeck('Mixed');
    const ids = {
        newActive: addCard(deck.id, 'new'),
        learnActive: addCard(deck.id, 'learning'),
        reviewActive: addCard(deck.id, 'review'),
        newSusp: addCard(deck.id, 'new', { suspended: 1 }),
        learnSusp: addCard(deck.id, 'relearning', { suspended: 1 }),
        reviewSusp: addCard(deck.id, 'review', { suspended: 1 }),
        newBuried: addCard(deck.id, 'new', { buriedUntil: FUTURE() }),
        reviewBuried: addCard(deck.id, 'review', { buriedUntil: FUTURE() }),
        reviewUnburied: addCard(deck.id, 'review', { buriedUntil: EXPIRED() }),
    };
    return { deck, ids };
}

const ACTIVE = (ids: ReturnType<typeof seedMixedDeck>['ids']) =>
    [ids.newActive, ids.learnActive, ids.reviewActive, ids.reviewUnburied].sort();

describe('queues exclude suspended and buried cards', () => {
    it('fetchDueCards, with and without daily limits', () => {
        const { deck, ids } = seedMixedDeck();
        expect(fetchDueCards(deck.id).map((c) => c.id).sort()).toEqual(ACTIVE(ids));
        expect(fetchDueCards(deck.id, U, 20, 200).map((c) => c.id).sort()).toEqual(ACTIVE(ids));
    });

    it('cross-deck queues (Review All, plan pool, Quick 5 source)', () => {
        const { ids } = seedMixedDeck();
        expect(fetchDueCardsCrossDeck(U, null, 20, 200).map((c) => c.id).sort()).toEqual(ACTIVE(ids));
        // An active plan's global new-card pool.
        expect(fetchDueCardsCrossDeck(U, null, 20, 200, 'step1', 10).map((c) => c.id).sort()).toEqual(ACTIVE(ids));
    });

    it('the deck "Review all" mode and the recap misses pass', () => {
        const { deck, ids } = seedMixedDeck();
        expect(fetchAllCardsForStudy(deck.id).map((c) => c.id).sort()).toEqual(ACTIVE(ids));
        expect(fetchCardsByIds(U, [ids.reviewSusp, ids.reviewBuried, ids.reviewActive]).map((c) => c.id)).toEqual([ids.reviewActive]);
    });

    it('due counts and deck stats; stats report what was set aside', () => {
        const { deck } = seedMixedDeck();
        expect(fetchAllDueCardsCount(U)).toBe(4);
        expect(fetchAllDueCardsCount(U, 20, 200)).toBe(4);
        const stats = fetchDeckStats(deck.id, U, 20, 200);
        expect(stats).toMatchObject({
            newCount: 1, newTotal: 1, learningCount: 1, reviewCount: 2, totalCount: 9,
            suspendedCount: 3, buriedCount: 2, leechCount: 0,
        });
    });

    it('forecasts and plan inventory skip suspended cards', () => {
        const deck = newDeck('F');
        const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
        addCard(deck.id, 'review', { due: tomorrow });
        addCard(deck.id, 'review', { due: tomorrow, suspended: 1 });
        addCard(deck.id, 'new');
        addCard(deck.id, 'new', { suspended: 1 });
        const from = new Date(Date.now() + 3_600_000).toISOString();
        const to = new Date(Date.now() + 2 * 86_400_000).toISOString();
        expect(countDueInWindow(U, null, from, to)).toBe(1);
        expect(getDeckUnseenCounts(U).find((d) => d.deckId === deck.id)?.unseenCount).toBe(1);
    });

    it('time travel never redistributes suspended overdue cards', () => {
        const deck = newDeck('TT');
        const longAgo = new Date(Date.now() - 10 * 86_400_000).toISOString();
        for (const suspended of [0, 1]) {
            const id = addCard(deck.id, 'review', { due: longAgo, suspended });
            h.db.prepare('UPDATE cards SET last_review = ? WHERE id = ?').run(longAgo, id);
        }
        expect(timeTravelPreview(U, 3).overdueCount).toBe(1);
    });

    it('the deck card list still shows every card, with its triage state', () => {
        const { deck, ids } = seedMixedDeck();
        const all = fetchAllCardsForDeck(deck.id);
        expect(all).toHaveLength(9);
        expect(all.find((c) => c.id === ids.reviewSusp)).toMatchObject({ suspended: 1, flag: 0, is_leech: 0 });
        expect(all.find((c) => c.id === ids.reviewBuried)?.buried_until).toBeTruthy();
    });
});

describe('triage writes', () => {
    it('suspend / unsuspend / bury / unbury / flag change the queue and never write a review', () => {
        const deck = newDeck('W');
        const a = addCard(deck.id, 'review');
        const b = addCard(deck.id, 'review');

        expect(updateCardTriage(U, [a], { suspended: 1 })).toBe(1);
        expect(fetchDueCards(deck.id).map((c) => c.id)).toEqual([b]);
        updateCardTriage(U, [b], { buried_until: FUTURE() });
        expect(fetchDueCards(deck.id)).toEqual([]);

        updateCardTriage(U, [a], { suspended: 0 });
        updateCardTriage(U, [b], { buried_until: null });
        updateCardTriage(U, [a, b], { flag: 3 });
        expect(fetchDueCards(deck.id).map((c) => [c.id, c.flag]).sort()).toEqual([[a, 3], [b, 3]]);

        const reviews = h.db.prepare('SELECT COUNT(*) AS n FROM reviews').get() as { n: number };
        expect(reviews.n).toBe(0);
    });

    it('only touches the caller\'s own cards and bumps updated_at for sync', () => {
        const deck = newDeck('O');
        const mine = addCard(deck.id, 'review');
        h.db.prepare(`INSERT INTO cards (id, user_id, note_id, state, due, created_at, updated_at)
                      VALUES ('theirs', 'u2', 'nX', 'review', ?, ?, ?)`).run(PAST, TS, TS);
        expect(updateCardTriage(U, [mine, 'theirs', 'ghost'], { suspended: 1 })).toBe(1);
        const rows = h.db.prepare('SELECT id, suspended, updated_at FROM cards ORDER BY id').all() as Array<{ id: string; suspended: number; updated_at: string }>;
        expect(rows.find((r) => r.id === 'theirs')).toMatchObject({ suspended: 0, updated_at: TS });
        expect(rows.find((r) => r.id === mine)!.updated_at > TS).toBe(true);
    });

    it('"Unsuspend all" clears one deck\'s suspensions only', () => {
        const d1 = newDeck('D1');
        const d2 = newDeck('D2');
        addCard(d1.id, 'new', { suspended: 1 });
        addCard(d1.id, 'new', { suspended: 1 });
        const other = addCard(d2.id, 'new', { suspended: 1 });
        expect(unsuspendDeck(U, d1.id)).toBe(2);
        expect(fetchDeckStats(d1.id).suspendedCount).toBe(0);
        expect((h.db.prepare('SELECT suspended FROM cards WHERE id = ?').get(other) as { suspended: number }).suspended).toBe(1);
    });

    it('a grade can mark the card a leech in the same write', () => {
        const deck = newDeck('L');
        const id = addCard(deck.id, 'review');
        recordReview(id, { state: 'relearning', lapses: 6, is_leech: 1 }, {
            user_id: U, card_id: id, rating: 'again', session_id: 's', deck_id: deck.id, review_index: 1,
            review_duration_ms: 1000, state_before: 'review', stability_before: 5, difficulty_before: 5,
            state_after: 'relearning', stability_after: 1, difficulty_after: 6, scheduled_days: 0,
        });
        expect(fetchDeckStats(deck.id).leechCount).toBe(1);
    });
});

describe('migration 28 (card triage)', () => {
    it('adds the columns, suspends cards Anki had suspended, and marks existing leeches', () => {
        h.db.close();
        h.db = setupDb(27); // schema just before migration 28
        const ins = h.db.prepare(`INSERT INTO cards (id, user_id, note_id, state, due, lapses, anki_meta, created_at, updated_at)
                                  VALUES (?, 'u1', 'n', 'review', ?, ?, ?, ?, ?)`);
        ins.run('anki-susp', PAST, 0, JSON.stringify({ queue: -1, mod: 1 }), TS, TS);
        ins.run('anki-active', PAST, 0, JSON.stringify({ queue: 2, mod: 1 }), TS, TS);
        ins.run('not-json', PAST, 0, 'garbage', TS, TS);
        ins.run('leech', PAST, 6, null, TS, TS);
        migrate(h.db);
        const rows = h.db.prepare('SELECT id, suspended, buried_until, flag, is_leech, updated_at FROM cards ORDER BY id').all() as Array<Record<string, unknown>>;
        const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
        expect(byId['anki-susp']).toMatchObject({ suspended: 1, buried_until: null, flag: 0, is_leech: 0 });
        expect((byId['anki-susp'].updated_at as string) > TS).toBe(true);
        expect(byId['anki-active']).toMatchObject({ suspended: 0, updated_at: TS });
        expect(byId['not-json']).toMatchObject({ suspended: 0 });
        expect(byId['leech']).toMatchObject({ is_leech: 1, suspended: 0 });
    });
});

describe('sync codec', () => {
    it('pushes triage columns (booleans on the server) and pulls NULLs from older clients as defaults', () => {
        const deck = newDeck('S');
        const id = addCard(deck.id, 'review', { suspended: 1 });
        h.db.prepare('UPDATE cards SET flag = 2, buried_until = ? WHERE id = ?').run('2026-12-01T05:00:00.000Z', id);
        const part = serializeEntry(h.db, { table_name: 'cards', row_id: id, op: 'upsert', changed_at: TS }, U);
        expect(part?.kind).toBe('upsert');
        expect(part!.value).toMatchObject({ suspended: true, is_leech: false, flag: 2, buried_until: '2026-12-01T05:00:00.000Z' });

        // A row last written by an app version without triage: the columns are NULL.
        const remote = { ...part!.value, id: 'pulled', suspended: null, buried_until: null, flag: null, is_leech: null, deleted_at: null };
        applyRemoteRow(h.db, 'cards', remote, U, '/media');
        expect(h.db.prepare('SELECT suspended, buried_until, flag, is_leech FROM cards WHERE id = ?').get('pulled'))
            .toEqual({ suspended: 0, buried_until: null, flag: 0, is_leech: 0 });
    });
});
