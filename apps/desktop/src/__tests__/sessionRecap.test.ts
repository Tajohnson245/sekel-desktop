// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
    deriveRecap, splitDuration, tomorrowWindow, saveReflection, readReflections, latestReflection,
    type RatingLogEntry,
} from '../lib/sessionRecap';
import type { Rating } from '../lib/types';

const e = (cardId: string, deckId: string, rating: Rating, durationMs = 5000, practice = false): RatingLogEntry =>
    ({ cardId, deckId, rating, durationMs, practice });

const decks = new Map([['d1', 'Cardio'], ['d2', 'Renal']]);

describe('deriveRecap', () => {
    it('summarises an empty session honestly', () => {
        const r = deriveRecap([], decks);
        expect(r).toMatchObject({ reviewed: 0, durationMs: 0, accuracy: null, againCount: 0, missedCardIds: [], weakest: null, practiceOnly: false });
    });

    it('counts grades, time, same-session accuracy and Agains', () => {
        const r = deriveRecap([
            e('a', 'd1', 'good', 4000), e('b', 'd1', 'again', 9000), e('c', 'd2', 'hard', 6000), e('d', 'd2', 'easy', 1000),
        ], decks);
        expect(r.reviewed).toBe(4);
        expect(r.durationMs).toBe(20000);
        expect(r.againCount).toBe(1);
        expect(r.accuracy).toBe(75);
    });

    it('lists each missed card once, in the order first missed', () => {
        const r = deriveRecap([e('b', 'd1', 'again'), e('a', 'd1', 'again'), e('b', 'd1', 'again'), e('c', 'd1', 'good')], decks);
        expect(r.missedCardIds).toEqual(['b', 'a']);
        expect(r.againCount).toBe(3);
    });

    it('names the deck with the most Agains when there is no classification data', () => {
        const r = deriveRecap([e('a', 'd1', 'again'), e('b', 'd2', 'again'), e('c', 'd2', 'again'), e('d', 'd1', 'good')], decks);
        expect(r.weakest).toEqual({ kind: 'deck', key: 'd2', label: 'Renal', againCount: 2 });
    });

    it('prefers the blueprint system with the most misses over decks', () => {
        const r = deriveRecap([e('a', 'd1', 'again'), e('b', 'd2', 'again')], decks, [
            { key: 'renal', label: 'Renal & Urinary', missCount: 1 },
            { key: 'cardio', label: 'Cardiovascular', missCount: 2 },
            { key: 'none', label: 'Nothing', missCount: 0 },
        ]);
        expect(r.weakest).toEqual({ kind: 'system', key: 'cardio', label: 'Cardiovascular', againCount: 2 });
    });

    it('has no weakest area without misses, or when the deck is unknown', () => {
        expect(deriveRecap([e('a', 'd1', 'good')], decks, [{ key: 'x', label: 'X', missCount: 3 }]).weakest).toBeNull();
        expect(deriveRecap([e('a', 'gone', 'again')], decks).weakest).toBeNull();
    });

    it('flags a practice-only pass', () => {
        expect(deriveRecap([e('a', 'd1', 'again', 1, true), e('b', 'd1', 'good', 1, true)], decks).practiceOnly).toBe(true);
        expect(deriveRecap([e('a', 'd1', 'again', 1, true), e('b', 'd1', 'good', 1, false)], decks).practiceOnly).toBe(false);
    });

    it('counts confident misses and their re-checks without counting a re-check as another review (SEKEL-168)', () => {
        const r = deriveRecap([
            { ...e('a', 'd1', 'again'), confidence: 1 },
            { ...e('b', 'd1', 'again'), confidence: 1 },
            { ...e('c', 'd1', 'good'), confidence: 1 },
            { ...e('d', 'd1', 'again'), confidence: 0 },
            e('e', 'd1', 'again'),
            { ...e('a', 'd1', 'good', 2000, true), recheck: true },
            { ...e('b', 'd1', 'again', 2000, true), recheck: true },
        ], decks);
        expect(r.reviewed).toBe(5);
        expect(r.againCount).toBe(4);
        expect(r.accuracy).toBe(20);
        expect(r.missedCardIds).toEqual(['a', 'b', 'd', 'e']);
        expect(r.durationMs).toBe(5 * 5000 + 2 * 2000);
        expect(r.confidentMisses).toBe(2);
        expect(r.rechecked).toBe(2);
        expect(r.recheckedRight).toBe(1);
        expect(r.practiceOnly).toBe(false);
    });
});

describe('splitDuration', () => {
    it('uses seconds under a minute and whole minutes above', () => {
        expect(splitDuration(0)).toEqual({ value: 0, unit: 'sec' });
        expect(splitDuration(42_400)).toEqual({ value: 42, unit: 'sec' });
        expect(splitDuration(4 * 60_000 + 40_000)).toEqual({ value: 5, unit: 'min' });
    });
});

describe('tomorrowWindow', () => {
    it('spans local midnight to local midnight', () => {
        const now = new Date(2026, 2, 10, 23, 30);
        const { from, to } = tomorrowWindow(now);
        expect(new Date(from)).toEqual(new Date(2026, 2, 11));
        expect(new Date(to)).toEqual(new Date(2026, 2, 12));
    });
});

describe('reflections', () => {
    beforeEach(() => localStorage.clear());

    it('ignores blank input and trims what it keeps', () => {
        expect(saveReflection('   ', 's1')).toBeNull();
        expect(readReflections()).toEqual([]);
        saveReflection('  slow down on renal  ', 's1', new Date('2026-03-10T12:00:00Z'));
        expect(latestReflection()).toEqual({ sessionId: 's1', at: '2026-03-10T12:00:00.000Z', text: 'slow down on renal' });
    });

    it('keeps only the most recent 30', () => {
        for (let i = 0; i < 35; i++) saveReflection(`note ${i}`, null);
        const all = readReflections();
        expect(all).toHaveLength(30);
        expect(all[0].text).toBe('note 5');
        expect(latestReflection()?.text).toBe('note 34');
    });

    it('survives corrupt storage', () => {
        localStorage.setItem('sekel-session-reflections', '{not json');
        expect(readReflections()).toEqual([]);
        expect(latestReflection()).toBeNull();
    });
});
