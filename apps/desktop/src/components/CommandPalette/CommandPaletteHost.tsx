import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Search as SearchIcon } from 'lucide-react';
import CommandPalette from './CommandPalette';
import ShortcutSheet from './ShortcutSheet';
import { FeedbackSection } from '../Profile/FeedbackSection';
import { useToast } from '../UI';
import { useTheme } from '../ThemeProvider';
import { usePaletteStore } from '../../stores/paletteStore';
import { useUiPrefsStore } from '../../stores/uiPrefsStore';
import { useFocusModeStore } from '../../stores/focusModeStore';
import { useAuthStore } from '../../stores/authStore';
import { useProfileStore } from '../../stores/profileStore';
import { useOnboardingStore, clearOnboardingCompletedLocally } from '../../stores/onboardingStore';
import { useVisibleTourStepIds } from '../Onboarding/useVisibleTourStepIds';
import { useDeckEditor } from '../../contexts/DeckEditorContext';
import { useDecks } from '../../hooks/useDecks';
import { useDeckDueCounts, deckDueTotal } from '../../hooks/useDeckDueCounts';
import { useTodayStudyPlan } from '../../hooks/useTodayStudyPlan';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { useSyncStatus } from '../../hooks/useSyncStatus';
import { buildCommands, screenContext, type CommandActions, type ThemeName } from '../../lib/commandPalette/commands';
import { pushRecent, readRecent } from '../../lib/commandPalette/recent';
import { requestIntent } from '../../lib/commandPalette/intents';
import { searchNotes } from '../../lib/queries';
import { QUICK_SESSION_CARDS } from '../../lib/studyBudget';
import { isMacPlatform } from '../../lib/shortcuts';
import type { PaletteCommand } from '../../lib/commandPalette/types';
import type { UserProfile } from '@sekel/db';

const SYNC_UNAVAILABLE = new Set(['signed_out', 'disabled', 'unavailable']);

/** Focus `#id` once it renders (after a navigation), giving up after ~1s. */
function scrollToWhenReady(id: string) {
    let tries = 0;
    const tick = () => {
        const el = document.getElementById(id);
        if (el) {
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
            el.querySelector<HTMLElement>('input, button, [tabindex]')?.focus({ preventScroll: true });
            return;
        }
        if (++tries < 30) setTimeout(tick, 35);
    };
    setTimeout(tick, 0);
}

/**
 * Wires the command palette and the cheat sheet into the app shell
 * (SEKEL-164): builds the command list from live app state, runs the chosen
 * command, remembers it as recent, and restores focus on close.
 */
export default function CommandPaletteHost() {
    const paletteOpen = usePaletteStore((s) => s.paletteOpen);
    const sheetOpen = usePaletteStore((s) => s.sheetOpen);
    const closeSheet = usePaletteStore((s) => s.closeSheet);
    const [feedbackOpen, setFeedbackOpen] = useState(false);
    const mac = useMemo(() => isMacPlatform(), []);

    // Restore focus to wherever it was when an overlay opened.
    const returnFocusRef = useRef<HTMLElement | null>(null);
    const anyOpen = paletteOpen || sheetOpen;
    useEffect(() => {
        if (anyOpen) {
            if (!returnFocusRef.current) returnFocusRef.current = document.activeElement as HTMLElement | null;
            return;
        }
        const prev = returnFocusRef.current;
        returnFocusRef.current = null;
        if (!prev) return;
        // After a command ran, leave focus alone if it moved somewhere real
        // (e.g. a modal it opened); otherwise put it back.
        setTimeout(() => {
            const now = document.activeElement;
            if ((!now || now === document.body) && prev.isConnected) prev.focus({ preventScroll: true });
        }, 0);
    }, [anyOpen]);

    return (
        <>
            {paletteOpen && <PaletteContent mac={mac} onFeedback={() => setFeedbackOpen(true)} />}
            {sheetOpen && <ShortcutSheet onClose={closeSheet} mac={mac} />}
            {feedbackOpen && <FeedbackSection isOpen onClose={() => setFeedbackOpen(false)} />}
        </>
    );
}

/** Mounted only while the palette is open, so its data hooks cost nothing otherwise. */
function PaletteContent({ mac, onFeedback }: { mac: boolean; onFeedback: () => void }) {
    const { t, i18n } = useTranslation();
    const location = useLocation();
    const navigate = useNavigate();
    const appNav = useAppNavigation();
    const { showToast } = useToast();
    const closePalette = usePaletteStore((s) => s.closePalette);
    const openSheet = usePaletteStore((s) => s.openSheet);
    const { theme, setTheme } = useTheme();
    const userId = useAuthStore((s) => s.user?.id ?? '');
    const profile = useProfileStore((s) => s.profile);
    const upsertProfile = useProfileStore((s) => s.upsertProfile);
    const minimalStudyView = useUiPrefsStore((s) => s.minimalStudyView);
    const setMinimalStudyView = useUiPrefsStore((s) => s.setMinimalStudyView);
    const spaceGradesGood = useUiPrefsStore((s) => s.spaceGradesGood);
    const setSpaceGradesGood = useUiPrefsStore((s) => s.setSpaceGradesGood);
    const focusMode = useFocusModeStore((s) => s.active);
    const setFocusMode = useFocusModeStore((s) => s.setActive);
    const startOnboarding = useOnboardingStore((s) => s.start);
    const visibleTourStepIds = useVisibleTourStepIds();
    const { openDeckEditor } = useDeckEditor();
    const { data: decks = [] } = useDecks();
    const { byDeck } = useDeckDueCounts();
    const plan = useTodayStudyPlan();
    const syncStatus = useSyncStatus();
    const [recent, setRecent] = useState<string[]>(() => readRecent());

    const sc = screenContext(location.pathname);

    const actions: CommandActions = useMemo(() => ({
        navigate: (path) => navigate(path),
        startToday: () => appNav.goToCrossDeckSession({ scope: plan.scope }),
        startQuick: () => appNav.goToCrossDeckSession({ scope: plan.scope, limit: QUICK_SESSION_CARDS }),
        reviewAll: () => appNav.goToCrossDeckSession({ scope: 'all' }),
        studyDeck: (id) => appNav.goToStudy(id, 'due'),
        openDeck: (id) => appNav.goToDeck(id),
        newDeck: () => openDeckEditor(),
        newCard: (deckId) => {
            if (location.pathname !== `/decks/${deckId}`) appNav.goToDeck(deckId);
            requestIntent({ type: 'new-card', deckId });
        },
        importDeck: () => {
            if (location.pathname !== '/decks') appNav.goToDecks();
            requestIntent({ type: 'import' });
        },
        generate: (deckId) => appNav.goToDocuments(deckId),
        setMinimalStudyView: (v) => setMinimalStudyView(v),
        setSpaceGradesGood: (v) => setSpaceGradesGood(v),
        setFocusMode: (v) => setFocusMode(v),
        setTheme: (next: ThemeName) => {
            setTheme(next);
            if (userId) void upsertProfile(userId, { theme_preference: next as UserProfile['theme_preference'] });
        },
        setLanguage: (code) => {
            void i18n.changeLanguage(code);
            if (userId) void upsertProfile(userId, { language: code });
        },
        openMemoryTarget: () => {
            navigate('/profile#study');
            scrollToWhenReady('desired-retention');
        },
        openStudyPlan: () => {
            navigate('/profile#study');
            requestIntent({ type: 'edit-study-plan' });
        },
        openShortcuts: () => openSheet(),
        openFeedback: onFeedback,
        replayTour: () => {
            clearOnboardingCompletedLocally(userId);
            if (visibleTourStepIds.length > 0) startOnboarding(visibleTourStepIds);
        },
        syncNow: () => {
            window.electronAPI.sync.syncNow()
                .then((s) => showToast(
                    s.state === 'error' || s.state === 'offline' ? t('palette.sync_failed') : t('palette.sync_done'),
                    s.state === 'error' || s.state === 'offline' ? 'error' : 'success',
                ))
                .catch(() => showToast(t('palette.sync_failed'), 'error'));
        },
    }), [navigate, appNav, plan.scope, openDeckEditor, location.pathname, setMinimalStudyView, setSpaceGradesGood, setFocusMode,
        setTheme, userId, upsertProfile, i18n, openSheet, onFeedback, visibleTourStepIds, startOnboarding, showToast, t]);

    const commands = useMemo(() => buildCommands({
        t: (k, o) => String(t(k, o as never)),
        pathname: location.pathname,
        decks: decks.map((d) => ({ id: d.id, name: d.name, due: deckDueTotal(byDeck.get(d.id)) })),
        today: {
            dueCount: plan.isLoading ? 0 : plan.dueCount,
            estMinutes: plan.estMinutes,
            quickAvailable: !plan.isLoading && plan.dueCount > QUICK_SESSION_CARDS,
        },
        theme: profile?.theme_preference ?? theme,
        language: i18n.language,
        minimalStudyView,
        spaceGradesGood,
        focusMode,
        syncAvailable: !!syncStatus && !SYNC_UNAVAILABLE.has(syncStatus.state) && typeof window.electronAPI?.sync?.syncNow === 'function',
        tourAvailable: visibleTourStepIds.length > 0,
        mac,
        actions,
    }), [t, location.pathname, decks, byDeck, plan.isLoading, plan.dueCount, plan.estMinutes, profile?.theme_preference, theme,
        i18n.language, minimalStudyView, spaceGradesGood, focusMode, syncStatus, visibleTourStepIds.length, mac, actions]);

    const searchCards = useCallback(async (query: string): Promise<PaletteCommand[]> => {
        if (!userId) return [];
        const hits = await searchNotes(userId, query, 20);
        return hits.map((h) => ({
            id: `card.${h.noteId}`,
            group: 'cards' as const,
            label: h.snippet,
            hint: h.deckName,
            icon: SearchIcon,
            run: () => {
                if (location.pathname !== `/decks/${h.deckId}`) appNav.goToDeck(h.deckId);
                requestIntent({ type: 'filter-cards', deckId: h.deckId, query });
            },
        }));
    }, [userId, appNav, location.pathname]);

    const onRun = (cmd: PaletteCommand) => {
        // Card hits are one-off; only commands go into the recent list.
        if (cmd.group !== 'cards') setRecent(pushRecent(cmd.id, recent));
        closePalette();
        cmd.run();
    };

    return (
        <CommandPalette
            commands={commands}
            recent={recent}
            onClose={closePalette}
            onRun={onRun}
            searchCards={sc.inStudy ? undefined : searchCards}
            notice={sc.inStudy ? t('palette.study_notice') : undefined}
            mac={mac}
        />
    );
}
