import {
    LayoutDashboard, GraduationCap, Layers, CalendarRange, BarChart3, Settings, FileStack,
    Sparkles, ImageIcon, Play, Zap, Repeat, BookOpen, FolderOpen, Plus, FilePlus2, Upload,
    FileText, EyeOff, Palette, Languages, Space, Target, Keyboard, MessageSquare, RotateCcw,
    RefreshCw, User, SlidersHorizontal, HardDrive, ShieldCheck, CalendarClock, Maximize2,
    ListChecks,
} from 'lucide-react';
import type { PaletteCommand } from './types';
import { shortcutKeys } from '../shortcuts';

/**
 * The command registry (SEKEL-164). Pure: given what the app knows right now
 * (screen, decks, prefs) and a bag of actions, return every command that is
 * available. Each definition carries a context predicate (`when`) and whether
 * it is safe mid-study-session (`safeInStudy`): inside a session the palette
 * only offers commands that don't leave or disturb the session.
 */

export type Translate = (key: string, opts?: Record<string, unknown>) => string;

export const THEMES = ['system', 'dark', 'light', 'red', 'purple', 'pink', 'turquoise'] as const;
export type ThemeName = typeof THEMES[number];

export const LANGUAGES: readonly { code: string; name: string; english: string }[] = [
    { code: 'en', name: 'English', english: 'English' },
    { code: 'de', name: 'Deutsch', english: 'German' },
    { code: 'es', name: 'Español', english: 'Spanish' },
    { code: 'fr', name: 'Français', english: 'French' },
    { code: 'zh', name: '中文', english: 'Chinese' },
];

export const SETTINGS_TABS = ['profile', 'preferences', 'study', 'backup', 'account'] as const;

export interface PaletteDeck {
    id: string;
    name: string;
    /** Cards actionable now (review + learning). */
    due: number;
}

export interface CommandActions {
    navigate: (path: string) => void;
    startToday: () => void;
    startQuick: () => void;
    reviewAll: () => void;
    studyDeck: (deckId: string) => void;
    openDeck: (deckId: string) => void;
    newDeck: () => void;
    newCard: (deckId: string) => void;
    importDeck: () => void;
    generate: (deckId?: string) => void;
    setMinimalStudyView: (value: boolean) => void;
    setSpaceGradesGood: (value: boolean) => void;
    /** Focus mode (SEKEL-167): full screen, minimal study view, notifications muted. */
    setFocusMode: (value: boolean) => void;
    setTheme: (theme: ThemeName) => void;
    setLanguage: (code: string) => void;
    openMemoryTarget: () => void;
    /** Settings → Study with the study plan editor open (SEKEL-166). */
    openStudyPlan: () => void;
    openShortcuts: () => void;
    openFeedback: () => void;
    replayTour: () => void;
    syncNow: () => void;
}

export interface CommandContext {
    t: Translate;
    /** Router pathname, e.g. "/decks/abc". */
    pathname: string;
    decks: readonly PaletteDeck[];
    /** Today's study (the TodayCta resolution). */
    today: { dueCount: number; estMinutes: number; quickAvailable: boolean };
    theme: string;
    language: string;
    minimalStudyView: boolean;
    spaceGradesGood: boolean;
    /** Focus mode is on (SEKEL-167). */
    focusMode?: boolean;
    syncAvailable: boolean;
    tourAvailable: boolean;
    mac?: boolean;
    actions: CommandActions;
}

export interface ScreenContext {
    inStudy: boolean;
    deckId: string | null;
    screen: string;
}

/** Where are we? Study sessions are /study/session and /decks/:id/study. */
export function screenContext(pathname: string): ScreenContext {
    const inStudy = pathname.startsWith('/study/session') || /^\/decks\/[^/]+\/study/.test(pathname);
    const m = pathname.match(/^\/decks\/([^/]+)/);
    const screen = pathname === '/' ? 'dashboard' : pathname.split('/')[1] ?? '';
    return { inStudy, deckId: m ? decodeURIComponent(m[1]) : null, screen };
}

interface CommandDef extends Omit<PaletteCommand, 'run'> {
    run: () => void;
    when?: (ctx: CommandContext, screen: ScreenContext) => boolean;
    safeInStudy?: boolean;
}

export function buildCommands(ctx: CommandContext): PaletteCommand[] {
    const { t, actions: a } = ctx;
    const sc = screenContext(ctx.pathname);
    const defs: CommandDef[] = [];
    const nav = (id: string, path: string, label: string, aliases: string[], icon: CommandDef['icon'], extra: Partial<CommandDef> = {}) =>
        defs.push({
            id: `nav.${id}`,
            group: 'navigation',
            label: t('palette.cmd.go_to', { name: label }),
            aliases: [label, ...aliases],
            icon,
            run: () => a.navigate(path),
            when: () => ctx.pathname !== path,
            ...extra,
        });

    // ── Navigation ──────────────────────────────────────────────────────────
    nav('dashboard', '/', t('nav.dashboard'), ['dashboard', 'home', 'start'], LayoutDashboard);
    nav('study', '/study', t('nav.study'), ['study hub', 'study', 'review'], GraduationCap);
    nav('questions', '/questions', t('nav.questions'), ['question bank', 'qbank', 'mcq', 'multiple choice', 'practice test', 'quiz', 'pretest'], ListChecks);
    nav('decks', '/decks', t('nav.decks'), ['decks', 'library', 'browse'], Layers, { suggest: 6 });
    nav('plan', '/plan', t('nav.plan'), ['plan', 'exam', 'schedule'], CalendarRange);
    nav('statistics', '/statistics', t('nav.statistics'), ['statistics', 'stats', 'analytics', 'progress', 'retention'], BarChart3, { suggest: 7 });
    nav('settings', '/profile', t('profile.settings'), ['settings', 'preferences', 'options', 'profile'], Settings, {
        shortcut: shortcutKeys('settings', ctx.mac),
    });
    nav('drafts', '/drafts', t('nav.drafts'), ['drafts', 'generated cards'], FileStack);
    nav('generate', '/documents', t('nav.generate'), ['generate flashcards', 'ai', 'documents'], Sparkles);
    nav('image-occlusion', '/image-occlusion', t('nav.image_occlusion'), ['visual cards', 'image occlusion', 'images'], ImageIcon);

    const tabIcons: Record<typeof SETTINGS_TABS[number], CommandDef['icon']> = {
        profile: User, preferences: SlidersHorizontal, study: GraduationCap, backup: HardDrive, account: ShieldCheck,
    };
    for (const tab of SETTINGS_TABS) {
        const tabLabel = t(`profile.tab_${tab}`);
        defs.push({
            id: `settings.${tab}`,
            group: 'navigation',
            label: t('palette.cmd.settings_tab', { tab: tabLabel }),
            aliases: [`settings ${tab}`, tabLabel, tab],
            icon: tabIcons[tab],
            run: () => a.navigate(`/profile#${tab}`),
        });
    }

    // ── Study ───────────────────────────────────────────────────────────────
    if (ctx.today.dueCount > 0) {
        defs.push({
            id: 'study.today',
            group: 'study',
            label: t('todayCta.review_n', { count: ctx.today.dueCount, min: ctx.today.estMinutes }),
            aliases: ["start today's review", 'review today', 'study now', 'start', t('palette.cmd.today_alias')],
            icon: Play,
            suggest: 0,
            run: a.startToday,
        });
    }
    if (ctx.today.quickAvailable) {
        defs.push({
            id: 'study.quick',
            group: 'study',
            label: t('palette.cmd.quick'),
            aliases: ['quick 5', 'quick session', 'short session', 'five minutes'],
            icon: Zap,
            suggest: 1,
            run: a.startQuick,
        });
    }
    defs.push({
        id: 'study.review_all',
        group: 'study',
        label: t('palette.cmd.review_all'),
        aliases: ['review all', 'all decks', 'study everything'],
        icon: Repeat,
        run: a.reviewAll,
    });

    // ── Decks: one study + one open entry per deck ───────────────────────────
    for (const d of ctx.decks) {
        const isCurrent = sc.deckId === d.id;
        defs.push({
            id: `deck.study.${d.id}`,
            group: 'decks',
            label: t('palette.cmd.study_deck', { name: d.name }),
            aliases: [d.name, `study ${d.name}`, `review ${d.name}`],
            hint: t('palette.due_count', { count: d.due }),
            icon: BookOpen,
            contextual: isCurrent,
            // Prefer studying a deck with work waiting over opening it.
            weight: d.due > 0 ? 10 : -5,
            run: () => a.studyDeck(d.id),
        });
        defs.push({
            id: `deck.open.${d.id}`,
            group: 'decks',
            label: t('palette.cmd.open_deck', { name: d.name }),
            aliases: [d.name, `open ${d.name}`, `browse ${d.name}`],
            icon: FolderOpen,
            when: () => !isCurrent,
            run: () => a.openDeck(d.id),
        });
    }

    // ── Create ──────────────────────────────────────────────────────────────
    defs.push({
        id: 'create.deck',
        group: 'create',
        label: t('palette.cmd.new_deck'),
        aliases: ['new deck', 'create deck', 'add deck'],
        icon: Plus,
        shortcut: sc.screen === 'decks' && !sc.deckId ? shortcutKeys('newDeck', ctx.mac) : undefined,
        suggest: 8,
        run: a.newDeck,
    });
    const currentDeck = sc.deckId ? ctx.decks.find((d) => d.id === sc.deckId) : undefined;
    if (currentDeck) {
        defs.push({
            id: 'create.card',
            group: 'create',
            label: t('palette.cmd.new_card', { name: currentDeck.name }),
            aliases: ['new card', 'add card', 'create card', 'new note'],
            icon: FilePlus2,
            contextual: true,
            run: () => a.newCard(currentDeck.id),
            when: (_c, s) => !s.inStudy,
        });
    }
    defs.push({
        id: 'create.import',
        group: 'create',
        label: t('palette.cmd.import'),
        aliases: ['import', 'apkg', 'anki', 'import deck', 'open file'],
        icon: Upload,
        run: a.importDeck,
    });
    defs.push({
        id: 'create.generate',
        group: 'create',
        label: currentDeck ? t('palette.cmd.generate_into', { name: currentDeck.name }) : t('palette.cmd.generate'),
        aliases: ['generate from document', 'pdf', 'upload document', 'ai cards', 'generate'],
        icon: FileText,
        contextual: !!currentDeck && !sc.inStudy,
        run: () => a.generate(currentDeck?.id),
    });

    // ── Toggles (safe mid-session) ──────────────────────────────────────────
    defs.push({
        id: 'toggle.focus_mode',
        group: 'toggles',
        label: ctx.focusMode ? t('palette.cmd.focus_mode_off') : t('palette.cmd.focus_mode_on'),
        aliases: ['focus mode', 'full screen', 'fullscreen', 'distraction free', 'zen', 'do not disturb', 'mute notifications'],
        icon: Maximize2,
        shortcut: shortcutKeys('focusMode', ctx.mac),
        contextual: true,
        safeInStudy: true,
        // A study-session mode: it hides the session chrome and ends with the session.
        when: (_c, s) => s.inStudy,
        run: () => a.setFocusMode(!ctx.focusMode),
    });
    defs.push({
        id: 'toggle.minimal',
        group: 'toggles',
        label: ctx.minimalStudyView ? t('palette.cmd.minimal_off') : t('palette.cmd.minimal_on'),
        aliases: ['minimal study view', 'hide hints', 'hide footer', 'clean view'],
        icon: EyeOff,
        contextual: sc.inStudy,
        safeInStudy: true,
        run: () => a.setMinimalStudyView(!ctx.minimalStudyView),
    });
    defs.push({
        id: 'toggle.space_good',
        group: 'toggles',
        label: ctx.spaceGradesGood ? t('palette.cmd.space_good_off') : t('palette.cmd.space_good_on'),
        aliases: ['space grades good', 'space bar', 'spacebar', 'anki'],
        icon: Space,
        safeInStudy: true,
        run: () => a.setSpaceGradesGood(!ctx.spaceGradesGood),
    });
    for (const theme of THEMES) {
        const name = t(`profile.theme_${theme}`);
        defs.push({
            id: `theme.${theme}`,
            group: 'toggles',
            label: t('palette.cmd.theme', { name }),
            aliases: [`theme ${theme}`, `${theme} mode`, 'theme', 'appearance', 'color', name],
            hint: ctx.theme === theme ? t('palette.current') : undefined,
            icon: Palette,
            safeInStudy: true,
            run: () => a.setTheme(theme),
            when: () => ctx.theme !== theme,
        });
    }
    for (const lang of LANGUAGES) {
        defs.push({
            id: `lang.${lang.code}`,
            group: 'toggles',
            label: t('palette.cmd.language', { name: lang.name }),
            aliases: [`language ${lang.english}`, lang.name, lang.english, 'language', 'locale'],
            icon: Languages,
            run: () => a.setLanguage(lang.code),
            when: () => !ctx.language.startsWith(lang.code),
        });
    }
    defs.push({
        id: 'settings.memory_target',
        group: 'toggles',
        label: t('palette.cmd.memory_target'),
        aliases: ['memory target', 'desired retention', 'retention target', 'fsrs', 'workload'],
        icon: Target,
        run: a.openMemoryTarget,
    });
    defs.push({
        id: 'settings.study_plan',
        group: 'toggles',
        label: t('palette.cmd.study_plan'),
        aliases: ['study plan', 'study time', 'edit study plan time', 'reminder time', 'when to study', 'habit', 'schedule'],
        icon: CalendarClock,
        run: a.openStudyPlan,
    });

    // ── Help ────────────────────────────────────────────────────────────────
    defs.push({
        id: 'help.shortcuts',
        group: 'help',
        label: t('palette.cmd.shortcuts'),
        aliases: ['keyboard shortcuts', 'cheat sheet', 'hotkeys', 'keys', 'help'],
        icon: Keyboard,
        shortcut: shortcutKeys('cheatSheet', ctx.mac),
        safeInStudy: true,
        suggest: 9,
        run: a.openShortcuts,
    });
    defs.push({
        id: 'help.feedback',
        group: 'help',
        label: t('palette.cmd.feedback'),
        aliases: ['send feedback', 'report bug', 'bug', 'feature request', 'contact'],
        icon: MessageSquare,
        safeInStudy: true,
        run: a.openFeedback,
    });
    if (ctx.tourAvailable) {
        defs.push({
            id: 'help.tour',
            group: 'help',
            label: t('palette.cmd.tour'),
            aliases: ['replay tour', 'onboarding', 'tutorial', "what's new", 'whats new', 'guide'],
            icon: RotateCcw,
            run: a.replayTour,
        });
    }
    if (ctx.syncAvailable) {
        defs.push({
            id: 'help.sync',
            group: 'help',
            label: t('palette.cmd.sync'),
            aliases: ['sync now', 'synchronize', 'cloud', 'upload', 'refresh', 'retry'],
            icon: RefreshCw,
            safeInStudy: true,
            run: a.syncNow,
        });
    }

    // Mid-session the list is short: suggest every safe command except the
    // theme variants (those are a search away).
    if (sc.inStudy) {
        defs.forEach((d, i) => {
            if (d.safeInStudy && d.suggest === undefined && !d.id.startsWith('theme.')) d.suggest = 20 + i;
        });
    }

    return defs
        .filter((d) => (sc.inStudy ? d.safeInStudy === true : true))
        .filter((d) => (d.when ? d.when(ctx, sc) : true))
        .map(({ when: _when, safeInStudy: _safe, ...cmd }) => cmd);
}
