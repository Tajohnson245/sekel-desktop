import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useDecks, useDueCardsCrossDeck, useDueCardsFocusedCrossDeck, useCardsByIds } from '../../hooks/useDecks';
import { useCreateStudySession } from '../../hooks/useSessions';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useActivePlan } from '../../hooks/usePlan';
import { useDeckDueCounts } from '../../hooks/useDeckDueCounts';
import { useAuthStore } from '../../stores/authStore';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { useTranslation } from 'react-i18next';
import { selectPriorityQueue, buildMissesSession } from '../../lib/studyQueue';
import { QUICK_SESSION_CARDS } from '../../lib/studyBudget';
import StudyPlayer from './StudyPlayer';
import type { StudySource } from './studySource';

/**
 * Cross-deck study (SEKEL-137) — pools due (Review All) or weak-system (Focused)
 * cards across decks and drives the shared StudyPlayer engine. Query grammar:
 *   ?mode=due                         — Review All
 *   &focus=intelligence&systems=k1,k2 — Focused (weak blueprint systems)
 *   &scope=plan|all                   — plan-scoped decks vs every deck
 *   &limit=N                          — short session: the N most urgent cards (Quick 5)
 *   &misses=id1,id2                   — the recap's pass over a session's Again cards
 *
 * Every distinct query string mounts a fresh session, so moving between the
 * quick, full and misses passes (all on this one route) never reuses the
 * previous pass's queue observers or player state.
 */
export default function CrossDeckStudySession() {
    const [searchParams] = useSearchParams();
    return <CrossDeckStudySessionInner key={searchParams.toString()} />;
}

function CrossDeckStudySessionInner() {
    const [searchParams] = useSearchParams();
    const focusMode = searchParams.get('focus');
    const systemsParam = searchParams.get('systems');
    const scope: 'plan' | 'all' = searchParams.get('scope') === 'all' ? 'all' : 'plan';
    const missesParam = searchParams.get('misses');
    const missedIds = useMemo(
        () => (missesParam ? missesParam.split(',').filter(Boolean) : []),
        [missesParam],
    );
    const isMisses = missedIds.length > 0;
    const systemKeys = !isMisses && focusMode === 'intelligence' && systemsParam
        ? systemsParam.split(',').filter(Boolean)
        : [];
    const isFocused = systemKeys.length > 0;

    const userId = useAuthStore((s) => s.user?.id ?? '');
    const { t } = useTranslation();
    const { goToStudyHub, goToCrossDeckSession, goToMissesSession } = useAppNavigation();
    const { data: decks = [] } = useDecks();
    const { data: examProfile } = useExamProfile();
    const examKey = examProfile?.exam_key;
    const { data: activePlan } = useActivePlan(examKey);
    const { topDueDeckId } = useDeckDueCounts();

    // Resolve the scope toggle to a deck-id set: 'all' → null (every owned deck);
    // 'plan' → the active plan's deckFilter (itself null when the plan is unscoped,
    // which also means "all decks"). Kept identical to the StudyHub's resolution.
    const planDeckIds = activePlan?.plan.deckFilter ?? null;
    const deckIds = scope === 'all' ? null : planDeckIds;

    // When studying the active plan's scope, enforce its new-card rate as a single
    // GLOBAL budget across the scoped decks (not per deck). The Focused / Sekel
    // Intelligence path is intentionally left per-deck so it can surface everything
    // the user is struggling on.
    const useGlobalNewBudget = scope === 'plan' && !!activePlan;
    const dueResult = useDueCardsCrossDeck(deckIds, examKey, !isFocused && !isMisses, useGlobalNewBudget);
    const focusedResult = useDueCardsFocusedCrossDeck(deckIds, systemKeys, examKey, isFocused);
    const missesResult = useCardsByIds(missedIds, isMisses);
    const { data: queue, isLoading, isFetching, refetch } = isMisses
        ? missesResult
        : isFocused ? focusedResult : dueResult;

    // ?limit=N — a short session (Quick 5, the Dashboard's welcome-back catch-up)
    // serves the N most URGENT cards, not the first N of the full-pass order.
    const limit = isMisses ? 0 : Number(searchParams.get('limit')) || 0;
    const { cards, practiceIds } = useMemo(() => {
        const all = queue ?? [];
        if (isMisses) {
            const built = buildMissesSession(all, missedIds);
            return { cards: built.cards, practiceIds: built.practiceIds };
        }
        return { cards: limit > 0 ? selectPriorityQueue(all, limit) : all, practiceIds: undefined };
    }, [queue, limit, isMisses, missedIds]);

    const createStudySession = useCreateStudySession();

    const source: StudySource = { kind: 'cross-deck', scope, deckIds, mode: 'due', systemKeys };
    const variant = isMisses ? 'misses' : limit > 0 ? 'quick' : 'standard';
    const title = isMisses
        ? t('recap.misses_session_title')
        : isFocused
            ? t('study.focused_title', { defaultValue: 'Focused Session' })
            : limit === QUICK_SESSION_CARDS
                ? t('todayCta.quick_session_title')
                : t('study.review_all_title', { defaultValue: 'Review All' });

    return (
        <StudyPlayer
            source={source}
            title={title}
            cards={cards}
            isLoading={isLoading}
            isFetching={isFetching}
            refetch={() => refetch()}
            practiceCardIds={practiceIds}
            variant={variant}
            // Today's full session offers a goal (SEKEL-167); a quick, focused or
            // misses pass is already a small, named goal of its own.
            offerGoal={variant === 'standard' && !isFocused}
            // A short or corrective pass continues into the full plan-scoped
            // session; a full pass re-reads its own queue (StudyPlayer default).
            onKeepGoing={variant === 'standard' ? undefined : () => goToCrossDeckSession({ scope })}
            onReviewMisses={(ids) => goToMissesSession(ids, scope)}
            createSession={() => {
                // Store a representative deck (deck_id is NOT NULL): prefer the first
                // in-scope card's deck, else the busiest deck, else any owned deck.
                const representativeDeckId = cards[0]?.note.deck_id ?? topDueDeckId ?? decks[0]?.id ?? '';
                return createStudySession
                    .mutateAsync({
                        userId,
                        kind: isFocused ? 'focused' : 'review_all',
                        representativeDeckId,
                        scope,
                        systemKeys: isFocused ? systemKeys : null,
                    })
                    .then((s) => s.id);
            }}
            onExit={() => goToStudyHub()}
        />
    );
}
