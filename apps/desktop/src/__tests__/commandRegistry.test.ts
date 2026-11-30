import { describe, it, expect, vi } from 'vitest';
import { buildCommands, screenContext, THEMES, type CommandContext, type CommandActions } from '../lib/commandPalette/commands';
import { rankCommands } from '../lib/commandPalette/rank';

// SEKEL-164: the command registry's context predicates.

const t = (k: string, o?: Record<string, unknown>) =>
    o ? `${k}(${Object.entries(o).map(([n, v]) => `${n}=${String(v)}`).join(',')})` : k;

function actions(): CommandActions {
    return {
        navigate: vi.fn(), startToday: vi.fn(), startQuick: vi.fn(), reviewAll: vi.fn(), studyDeck: vi.fn(),
        openDeck: vi.fn(), newDeck: vi.fn(), newCard: vi.fn(), importDeck: vi.fn(), generate: vi.fn(),
        setMinimalStudyView: vi.fn(), setSpaceGradesGood: vi.fn(), setFocusMode: vi.fn(), setTheme: vi.fn(), setLanguage: vi.fn(),
        openMemoryTarget: vi.fn(), openStudyPlan: vi.fn(), openShortcuts: vi.fn(), openFeedback: vi.fn(), replayTour: vi.fn(), syncNow: vi.fn(),
    };
}

function ctx(overrides: Partial<CommandContext> = {}): CommandContext {
    return {
        t,
        pathname: '/',
        decks: [
            { id: 'd1', name: 'Cardiology', due: 12 },
            { id: 'd2', name: 'Renal', due: 0 },
        ],
        today: { dueCount: 57, estMinutes: 14, quickAvailable: true },
        theme: 'dark',
        language: 'en',
        minimalStudyView: false,
        spaceGradesGood: true,
        syncAvailable: true,
        tourAvailable: true,
        mac: false,
        actions: actions(),
        ...overrides,
    };
}

const ids = (c: CommandContext) => buildCommands(c).map((x) => x.id);

describe('screenContext', () => {
    it('recognises study sessions and the current deck', () => {
        expect(screenContext('/study/session').inStudy).toBe(true);
        expect(screenContext('/decks/abc/study').inStudy).toBe(true);
        expect(screenContext('/decks/abc')).toEqual({ inStudy: false, deckId: 'abc', screen: 'decks' });
        expect(screenContext('/').screen).toBe('dashboard');
        expect(screenContext('/study').inStudy).toBe(false);
    });
});

describe('buildCommands', () => {
    it('offers navigation, study, create, toggles and help commands', () => {
        const all = ids(ctx());
        for (const id of ['nav.statistics', 'nav.decks', 'nav.plan', 'nav.settings', 'nav.drafts', 'nav.generate', 'nav.image-occlusion',
            'settings.preferences', 'settings.study', 'study.today', 'study.quick', 'study.review_all', 'create.deck',
            'create.import', 'create.generate', 'toggle.minimal', 'toggle.space_good', 'settings.memory_target',
            'help.shortcuts', 'help.feedback', 'help.tour', 'help.sync']) {
            expect(all).toContain(id);
        }
    });

    it('hides "Go to" for the screen you are on', () => {
        expect(ids(ctx({ pathname: '/statistics' }))).not.toContain('nav.statistics');
        expect(ids(ctx({ pathname: '/' }))).not.toContain('nav.dashboard');
    });

    it('lists a study entry per deck with its due count, and an open entry', () => {
        const cmds = buildCommands(ctx());
        const study = cmds.find((c) => c.id === 'deck.study.d1')!;
        expect(study.label).toBe('palette.cmd.study_deck(name=Cardiology)');
        expect(study.hint).toBe('palette.due_count(count=12)');
        expect(cmds.find((c) => c.id === 'deck.study.d2')!.hint).toBe('palette.due_count(count=0)');
        expect(cmds.some((c) => c.id === 'deck.open.d2')).toBe(true);
        // A deck with work waiting ranks its study entry above opening it.
        expect(rankCommands(cmds, 'cardio')[0].command.id).toBe('deck.study.d1');
    });

    it('drops Today / Quick 5 when nothing is due', () => {
        const none = ids(ctx({ today: { dueCount: 0, estMinutes: 0, quickAvailable: false } }));
        expect(none).not.toContain('study.today');
        expect(none).not.toContain('study.quick');
    });

    it('in a deck: offers "New card in <deck>", boosts that deck, and hides "Open" for it', () => {
        const cmds = buildCommands(ctx({ pathname: '/decks/d1' }));
        const newCard = cmds.find((c) => c.id === 'create.card')!;
        expect(newCard.label).toBe('palette.cmd.new_card(name=Cardiology)');
        expect(newCard.contextual).toBe(true);
        expect(cmds.find((c) => c.id === 'deck.study.d1')!.contextual).toBe(true);
        expect(cmds.some((c) => c.id === 'deck.open.d1')).toBe(false);
        newCard.run();
        expect(cmds.length).toBeGreaterThan(0);
        expect(ids(ctx({ pathname: '/decks' }))).not.toContain('create.card');
    });

    it('inside a study session only offers commands that keep the session', () => {
        for (const path of ['/study/session', '/decks/d1/study']) {
            const inStudy = ids(ctx({ pathname: path }));
            expect(inStudy).toContain('toggle.minimal');
            expect(inStudy).toContain('toggle.space_good');
            expect(inStudy).toContain('help.shortcuts');
            expect(inStudy).toContain('help.feedback');
            expect(inStudy).not.toContain('nav.decks');
            expect(inStudy).not.toContain('study.today');
            expect(inStudy).not.toContain('deck.study.d1');
            expect(inStudy).not.toContain('create.card');
            expect(inStudy).not.toContain('help.tour');
            expect(inStudy.some((id) => id.startsWith('lang.'))).toBe(false);
        }
        // The short mid-session list is suggested in full (themes stay a search away).
        const suggested = buildCommands(ctx({ pathname: '/study/session' })).filter((c) => c.suggest !== undefined).map((c) => c.id);
        expect(suggested).toEqual(expect.arrayContaining(['toggle.minimal', 'toggle.space_good', 'help.shortcuts', 'help.feedback', 'help.sync']));
        expect(suggested.some((id) => id.startsWith('theme.'))).toBe(false);
    });

    it('offers every theme but the current one, and every language but the current one', () => {
        const all = ids(ctx({ theme: 'purple', language: 'de-DE' }));
        expect(all.filter((id) => id.startsWith('theme.'))).toHaveLength(THEMES.length - 1);
        expect(all).not.toContain('theme.purple');
        expect(all).not.toContain('lang.de');
        expect(all).toContain('lang.en');
    });

    it('toggle labels and actions follow the current preference', () => {
        const c = ctx({ minimalStudyView: true, spaceGradesGood: false });
        const cmds = buildCommands(c);
        const minimal = cmds.find((x) => x.id === 'toggle.minimal')!;
        expect(minimal.label).toBe('palette.cmd.minimal_off');
        minimal.run();
        expect(c.actions.setMinimalStudyView).toHaveBeenCalledWith(false);
        const space = cmds.find((x) => x.id === 'toggle.space_good')!;
        expect(space.label).toBe('palette.cmd.space_good_on');
        space.run();
        expect(c.actions.setSpaceGradesGood).toHaveBeenCalledWith(true);
    });

    it('omits Sync now and the tour when unavailable', () => {
        const all = ids(ctx({ syncAvailable: false, tourAvailable: false }));
        expect(all).not.toContain('help.sync');
        expect(all).not.toContain('help.tour');
    });

    it('rows carry their shortcut so the palette teaches it', () => {
        const cmds = buildCommands(ctx({ mac: true }));
        expect(cmds.find((c) => c.id === 'nav.settings')!.shortcut).toEqual(['⌘', ',']);
        expect(cmds.find((c) => c.id === 'help.shortcuts')!.shortcut).toEqual(['?']);
        const win = buildCommands(ctx({ mac: false, pathname: '/decks' }));
        expect(win.find((c) => c.id === 'nav.settings')!.shortcut).toEqual(['Ctrl', ',']);
        expect(win.find((c) => c.id === 'create.deck')!.shortcut).toEqual(['N']);
    });

    it('English aliases make commands findable in any locale', () => {
        const cmds = buildCommands(ctx());
        expect(rankCommands(cmds, 'stat')[0].command.id).toBe('nav.statistics');
        expect(rankCommands(cmds, 'keyboard')[0].command.id).toBe('help.shortcuts');
        expect(rankCommands(cmds, 'import')[0].command.id).toBe('create.import');
    });
});

describe('focus mode command (SEKEL-167)', () => {
    it('is offered only inside a study session, with its Z shortcut, and toggles', () => {
        expect(ids(ctx({ pathname: '/decks' }))).not.toContain('toggle.focus_mode');
        const c = ctx({ pathname: '/study/session', focusMode: false });
        const cmd = buildCommands(c).find((x) => x.id === 'toggle.focus_mode')!;
        expect(cmd.label).toBe('palette.cmd.focus_mode_on');
        expect(cmd.shortcut).toEqual(['Z']);
        cmd.run();
        expect(c.actions.setFocusMode).toHaveBeenCalledWith(true);

        const on = ctx({ pathname: '/decks/d1/study', focusMode: true });
        const off = buildCommands(on).find((x) => x.id === 'toggle.focus_mode')!;
        expect(off.label).toBe('palette.cmd.focus_mode_off');
        off.run();
        expect(on.actions.setFocusMode).toHaveBeenCalledWith(false);
    });

    it('"focus mode" and "full screen" find it mid-session', () => {
        const cmds = buildCommands(ctx({ pathname: '/study/session' }));
        expect(rankCommands(cmds, 'focus mode')[0].command.id).toBe('toggle.focus_mode');
        expect(rankCommands(cmds, 'full screen')[0].command.id).toBe('toggle.focus_mode');
    });
});

describe('study plan command (SEKEL-166)', () => {
    it('"Edit study plan time" opens the study plan editor and is found by its words', () => {
        const c = ctx();
        const cmds = buildCommands(c);
        const cmd = cmds.find((x) => x.id === 'settings.study_plan');
        expect(cmd?.label).toBe('palette.cmd.study_plan');
        cmd!.run();
        expect(c.actions.openStudyPlan).toHaveBeenCalled();
        expect(rankCommands(cmds, 'study plan time')[0].command.id).toBe('settings.study_plan');
        // Not offered mid-session (it leaves the study screen).
        expect(ids(ctx({ pathname: '/study/session' }))).not.toContain('settings.study_plan');
    });
});
