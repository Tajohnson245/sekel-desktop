import { describe, it, expect, vi } from 'vitest';

vi.mock('../main/db/index', () => ({ getDb: vi.fn(), initDatabase: vi.fn() }));
import {
    LEECH_LAPSE_THRESHOLD, becomesLeech, flagKey, isAvailable, isBuried, matchesTriageFilter,
    nextFlag, nextLocalDayStartISO, normalizeFlag, patchQueueCard, removeFromQueue, restoreToQueue,
    sanitizeTriagePatch, triageRevert,
} from '../lib/cardTriage';
import { ankiTriage } from '../main/import/insertionEngine';
import { ankiTriageQueue } from '../main/export/builder';

describe('flags', () => {
    it('F cycles none → red → orange → green → blue → none', () => {
        const seen = [0];
        for (let i = 0; i < 5; i++) seen.push(nextFlag(seen[seen.length - 1]));
        expect(seen).toEqual([0, 1, 2, 3, 4, 0]);
    });

    it('clears an imported flag outside the cycle (pink and up)', () => {
        expect(nextFlag(5)).toBe(0);
        expect(nextFlag(7)).toBe(0);
        expect(nextFlag(null)).toBe(1);
    });

    it('names flags 1–7 and normalizes junk to 0', () => {
        expect(flagKey(1)).toBe('red');
        expect(flagKey(7)).toBe('purple');
        expect(flagKey(0)).toBeNull();
        expect(flagKey(9)).toBeNull();
        expect(normalizeFlag('3')).toBe(3);
        expect(normalizeFlag(12)).toBe(0);
        expect(normalizeFlag(undefined)).toBe(0);
    });
});

describe('bury', () => {
    it('buries until the start of the next local day', () => {
        const now = new Date(2026, 10, 29, 23, 59, 0);
        const until = new Date(nextLocalDayStartISO(now));
        expect([until.getFullYear(), until.getMonth(), until.getDate(), until.getHours(), until.getMinutes()])
            .toEqual([2026, 10, 30, 0, 0]);
    });

    it('a card is buried until that instant, then available again', () => {
        const until = nextLocalDayStartISO(new Date(2026, 10, 29, 9));
        const card = { suspended: 0, buried_until: until };
        expect(isBuried(card, new Date(2026, 10, 29, 22))).toBe(true);
        expect(isAvailable(card, new Date(2026, 10, 29, 22))).toBe(false);
        expect(isAvailable(card, new Date(2026, 10, 30, 0, 0, 1))).toBe(true);
    });

    it('a suspended card is never available', () => {
        expect(isAvailable({ suspended: 1, buried_until: null })).toBe(false);
    });
});

describe('leeches', () => {
    it('becomes a leech on the grade that reaches the threshold', () => {
        expect(becomesLeech({ lapses: LEECH_LAPSE_THRESHOLD - 1 }, LEECH_LAPSE_THRESHOLD)).toBe(true);
        expect(becomesLeech({ lapses: LEECH_LAPSE_THRESHOLD - 2 }, LEECH_LAPSE_THRESHOLD - 1)).toBe(false);
    });

    it('not when it already is one, or when the grade added no lapse', () => {
        expect(becomesLeech({ lapses: 6, is_leech: 1 }, 7)).toBe(false);
        expect(becomesLeech({ lapses: 7 }, 7)).toBe(false);
        expect(becomesLeech({ lapses: 5 }, undefined)).toBe(false);
    });
});

describe('undo patches', () => {
    it('reverts exactly the fields a patch touched', () => {
        const card = { suspended: 0, buried_until: null, flag: 2, is_leech: 1 };
        expect(triageRevert(card, { suspended: 1 })).toEqual({ suspended: 0 });
        expect(triageRevert(card, { buried_until: '2026-12-01T05:00:00.000Z' })).toEqual({ buried_until: null });
        expect(triageRevert(card, { flag: 3 })).toEqual({ flag: 2 });
    });
});

describe('in-session queue edits', () => {
    const q = ['A', 'B', 'C'].map((id) => ({ id, flag: 0 }));

    it('removing the current card slides the next one into its slot; restoring puts it back', () => {
        const removed = removeFromQueue(q, 1);
        expect(removed.map((c) => c.id)).toEqual(['A', 'C']);
        expect(restoreToQueue(removed, 1, q[1]).map((c) => c.id)).toEqual(['A', 'B', 'C']);
        // Out-of-range indexes are safe.
        expect(removeFromQueue(q, 9).map((c) => c.id)).toEqual(['A', 'B', 'C']);
        expect(restoreToQueue(removed, 9, q[1]).map((c) => c.id)).toEqual(['A', 'C', 'B']);
    });

    it('patches a card in place', () => {
        expect(patchQueueCard(q, 'B', { flag: 3 }).map((c) => c.flag)).toEqual([0, 3, 0]);
    });
});

describe('sanitizeTriagePatch (IPC boundary)', () => {
    it('accepts well-formed patches and normalizes the bury instant', () => {
        expect(sanitizeTriagePatch({ suspended: 1 })).toEqual({ suspended: 1 });
        expect(sanitizeTriagePatch({ buried_until: '2026-12-01T00:00:00Z' })).toEqual({ buried_until: '2026-12-01T00:00:00.000Z' });
        expect(sanitizeTriagePatch({ buried_until: null, flag: 0 })).toEqual({ buried_until: null, flag: 0 });
    });

    it('rejects malformed or empty patches', () => {
        expect(() => sanitizeTriagePatch(null)).toThrow();
        expect(() => sanitizeTriagePatch({})).toThrow();
        expect(() => sanitizeTriagePatch({ suspended: true })).toThrow();
        expect(() => sanitizeTriagePatch({ flag: 8 })).toThrow();
        expect(() => sanitizeTriagePatch({ buried_until: 'not a date' })).toThrow();
        // Unknown keys alone don't make a patch.
        expect(() => sanitizeTriagePatch({ state: 'new' })).toThrow();
    });
});

describe('deck detail filters', () => {
    const now = new Date('2026-11-29T12:00:00.000Z');
    const later = '2026-11-30T05:00:00.000Z';
    it('sorts cards into suspended / buried / leech / flagged', () => {
        expect(matchesTriageFilter({ suspended: 1 }, 'suspended', now)).toBe(true);
        expect(matchesTriageFilter({ suspended: 0, buried_until: later }, 'buried', now)).toBe(true);
        // A suspended card is listed as suspended, not buried.
        expect(matchesTriageFilter({ suspended: 1, buried_until: later }, 'buried', now)).toBe(false);
        expect(matchesTriageFilter({ is_leech: 1 }, 'leech', now)).toBe(true);
        expect(matchesTriageFilter({ flag: 4 }, 'flagged', now)).toBe(true);
        expect(matchesTriageFilter({ flag: 0 }, 'flagged', now)).toBe(false);
        expect(matchesTriageFilter({}, 'all', now)).toBe(true);
    });
});

describe('Anki mapping', () => {
    it('imports queue -1 as suspended, -2/-3 as buried, flag colours and leeches', () => {
        expect(ankiTriage({ queue: -1, flags: 0, lapses: 0 })).toEqual([1, null, 0, 0]);
        const [, buried] = ankiTriage({ queue: -3, flags: 0, lapses: 0 });
        expect(buried && Date.parse(buried) > Date.now()).toBe(true);
        expect(ankiTriage({ queue: -2, flags: 0, lapses: 0 })[1]).not.toBeNull();
        // The colour is the low 3 bits of `flags`.
        expect(ankiTriage({ queue: 2, flags: 0b1010, lapses: 0 })).toEqual([0, null, 2, 0]);
        expect(ankiTriage({ queue: 2, flags: 0, lapses: LEECH_LAPSE_THRESHOLD })[3]).toBe(1);
    });

    it('exports suspended as -1 and a live bury as -3; an expired bury is a normal queue', () => {
        expect(ankiTriageQueue({ suspended: 1 })).toBe(-1);
        expect(ankiTriageQueue({ suspended: 0, buried_until: new Date(Date.now() + 3_600_000).toISOString() })).toBe(-3);
        expect(ankiTriageQueue({ suspended: 0, buried_until: '2020-01-01T00:00:00.000Z' })).toBeNull();
        expect(ankiTriageQueue({ suspended: 0, buried_until: null })).toBeNull();
    });
});
