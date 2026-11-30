import { describe, it, expect, beforeEach } from 'vitest';
import { scoreMatch, normalize, MATCH_TIER } from '../lib/commandPalette/fuzzy';
import { rankCommands, emptyStateSections, recencyBoost, RECENT_BOOST_MAX } from '../lib/commandPalette/rank';
import { pushRecent, readRecent, RECENT_MAX } from '../lib/commandPalette/recent';
import type { PaletteCommand } from '../lib/commandPalette/types';

// SEKEL-164: the palette's matcher and ranking.

const cmd = (id: string, label: string, extra: Partial<PaletteCommand> = {}): PaletteCommand =>
    ({ id, group: 'navigation', label, run: () => undefined, ...extra });

describe('scoreMatch', () => {
    it('ranks exact > prefix > word prefix > substring > fuzzy', () => {
        const exact = scoreMatch('statistics', 'Statistics')!;
        const prefix = scoreMatch('stat', 'Statistics')!;
        const word = scoreMatch('stat', 'Go to Statistics')!;
        const sub = scoreMatch('tist', 'Statistics')!;
        const fuzzy = scoreMatch('sttcs', 'Statistics')!;
        expect(exact).toBe(MATCH_TIER.exact);
        expect(prefix).toBeGreaterThanOrEqual(MATCH_TIER.prefix);
        expect(exact).toBeGreaterThan(prefix);
        expect(prefix).toBeGreaterThan(word);
        expect(word).toBeGreaterThan(sub);
        expect(sub).toBeGreaterThan(fuzzy);
        expect(fuzzy).toBeGreaterThan(0);
        expect(fuzzy).toBeLessThanOrEqual(MATCH_TIER.fuzzyMax);
    });

    it('returns null when the characters are not all present in order', () => {
        expect(scoreMatch('xyz', 'Statistics')).toBeNull();
        expect(scoreMatch('sa', 'as')).toBeNull();
    });

    it('ignores case and diacritics', () => {
        expect(normalize('Français  Ü')).toBe('francais u');
        expect(scoreMatch('francais', 'Langue : Français')).toBeGreaterThanOrEqual(MATCH_TIER.wordPrefix);
        expect(scoreMatch('ubersicht', 'Übersicht')).toBe(MATCH_TIER.exact);
    });

    it('matches multi-word queries against word prefixes in order', () => {
        expect(scoreMatch('stu dec', 'Study deck Cardiology')).toBeGreaterThan(MATCH_TIER.substring);
    });

    it('rejects a short query scattered across a long string', () => {
        expect(scoreMatch('ay', 'a long string that eventually has y')).toBeNull();
        expect(scoreMatch('stat', 'Settings: Account')).toBeNull();
        expect(scoreMatch('stat', 'distraction free')).toBeGreaterThan(0);
    });
});

describe('rankCommands', () => {
    const commands = [
        cmd('nav.statistics', 'Go to Statistics', { aliases: ['statistics', 'stats'] }),
        cmd('nav.study', 'Go to Study', { aliases: ['study hub'] }),
        cmd('settings.study', 'Settings: Study'),
        cmd('fuzzy', 'Start a timed session'),
    ];

    it('"stat" puts Statistics first (prefix of an alias beats fuzzy)', () => {
        const ranked = rankCommands(commands, 'stat');
        expect(ranked[0].command.id).toBe('nav.statistics');
        // "Start a timed session" only matches fuzzily, so it ranks below.
        const ids = ranked.map((r) => r.command.id);
        expect(ids.indexOf('fuzzy')).toBeGreaterThan(ids.indexOf('nav.statistics'));
    });

    it('searches aliases, so English words find localized labels', () => {
        const de = [cmd('nav.statistics', 'Gehe zu Statistiken', { aliases: ['Statistiken', 'statistics', 'stats'] }),
            cmd('nav.decks', 'Gehe zu Stapel', { aliases: ['Stapel', 'decks'] })];
        expect(rankCommands(de, 'decks')[0].command.id).toBe('nav.decks');
        expect(rankCommands(de, 'statist')[0].command.id).toBe('nav.statistics');
    });

    it('a recently used command wins a tie, but never lifts a fuzzy match over a prefix match', () => {
        const pair = [cmd('a', 'Study Anatomy'), cmd('b', 'Study Biology')];
        expect(rankCommands(pair, 'study')[0].command.id).toBe('a'); // alphabetical tie-break
        expect(rankCommands(pair, 'study', { recent: ['b'] })[0].command.id).toBe('b');

        const mixed = [cmd('prefix', 'Statistics'), cmd('fuzzy', 'Start a timed session')];
        const ranked = rankCommands(mixed, 'stat', { recent: ['fuzzy'] });
        expect(ranked[0].command.id).toBe('prefix');
    });

    it('boosts commands relevant to the current screen', () => {
        const pair = [cmd('a', 'Study Anatomy'), cmd('b', 'Study Biochem', { contextual: true })];
        expect(rankCommands(pair, 'study')[0].command.id).toBe('b');
    });

    it('returns nothing for an empty query (the empty state lists Recent/Suggested instead)', () => {
        expect(rankCommands(commands, '   ')).toEqual([]);
    });

    it('recency boost decays with position', () => {
        const recent = ['x', 'y', 'z'];
        expect(recencyBoost('x', recent)).toBe(RECENT_BOOST_MAX);
        expect(recencyBoost('y', recent)).toBeLessThan(recencyBoost('x', recent));
        expect(recencyBoost('nope', recent)).toBe(0);
    });
});

describe('emptyStateSections', () => {
    it('lists recent commands still available here, then suggestions (contextual first)', () => {
        const commands = [
            cmd('one', 'One', { suggest: 1 }),
            cmd('two', 'Two', { suggest: 0 }),
            cmd('ctx', 'Context', { contextual: true }),
            cmd('plain', 'Plain'),
        ];
        const { recent, suggested } = emptyStateSections(commands, ['gone', 'plain', 'two']);
        expect(recent.map((c) => c.id)).toEqual(['plain', 'two']);
        expect(suggested.map((c) => c.id)).toEqual(['ctx', 'one']);
    });
});

describe('recent list', () => {
    beforeEach(() => {
        const store = new Map<string, string>();
        (globalThis as { localStorage?: Storage }).localStorage = {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
            clear: () => store.clear(),
            key: () => null,
            length: 0,
        };
    });

    it('moves a command to the front, de-duplicates, and caps at 20', () => {
        let list: string[] = [];
        for (let i = 0; i < 25; i++) list = pushRecent(`c${i}`, list);
        list = pushRecent('c10', list);
        expect(list[0]).toBe('c10');
        expect(list.length).toBe(RECENT_MAX);
        expect(new Set(list).size).toBe(list.length);
        expect(readRecent()).toEqual(list);
    });

    it('survives blocked or corrupt storage', () => {
        localStorage.setItem('sekel-palette-recent', '{not json');
        expect(readRecent()).toEqual([]);
        (globalThis as { localStorage?: unknown }).localStorage = {
            getItem: () => { throw new Error('blocked'); },
            setItem: () => { throw new Error('blocked'); },
        };
        expect(readRecent()).toEqual([]);
        expect(pushRecent('a', [])).toEqual(['a']);
    });
});
