/**
 * "What is today's study?" — the one resolution behind the today CTA on the
 * Dashboard and the Study Hub (SEKEL-161), so both surfaces show the same
 * count and launch the same plan-scoped cross-deck session.
 *
 * Scope: the active plan's decks when a plan exists, else every deck (the Study
 * Hub may pass its scope toggle instead). Counts come from the reconciled
 * per-deck stats (useDeckDueCounts) folded through computeReviewAllTotals, so
 * the plan's GLOBAL new-card budget is respected and the number equals what
 * the Review-All session will serve.
 */
import { useDecks } from './useDecks';
import { useDeckDueCounts } from './useDeckDueCounts';
import { useExamProfile } from './useExamProfile';
import { useActivePlan, useEffectivePlan, usePlanProgress } from './usePlan';
import { computeReviewAllTotals, estimateMinutes } from '../lib/studyBudget';
import type { Deck } from '../lib/types';

export interface TodayStudyPlan {
    scope: 'plan' | 'all';
    hasPlan: boolean;
    /** The plan's deck filter (null when no plan, or the plan covers every deck). */
    planDeckIds: string[] | null;
    /** Deck ids the scope resolves to (null = every deck). */
    scopeDeckIds: string[] | null;
    scopedDecks: Deck[];
    /** True when an active plan's global new budget governs the scope. */
    planScoped: boolean;
    newDoneToday: number;
    planNewTarget: number;
    globalNewRemaining: number | null;
    totalNew: number;
    totalLearning: number;
    totalReview: number;
    /** Cards the plan-scoped Review-All session serves right now. */
    dueCount: number;
    estMinutes: number;
    perDeckActionable: Record<string, number>;
    /** Unseen new cards in scope, including ones beyond today's new budget. */
    unseenNew: number;
    /** No new cards left to introduce today and no due reviews (learning steps may still cycle). */
    caughtUp: boolean;
    isLoading: boolean;
}

export function useTodayStudyPlan(scopeOverride?: 'plan' | 'all'): TodayStudyPlan {
    const { data: examProfile } = useExamProfile();
    const examKey = examProfile?.exam_key;
    const { data: activePlan } = useActivePlan(examKey);
    const { data: planProgress } = usePlanProgress(activePlan?.plan);
    const effectiveNewPerDay = useEffectivePlan().effectiveNewPerDay;
    const { data: decks = [], isLoading: decksLoading } = useDecks();
    const { byDeck, isLoading: countsLoading } = useDeckDueCounts();

    const hasPlan = !!activePlan;
    const scope: 'plan' | 'all' = scopeOverride ?? (hasPlan ? 'plan' : 'all');
    const planDeckIds = activePlan?.plan.deckFilter ?? null;
    const scopeDeckIds = scope === 'all' ? null : planDeckIds;
    const scopedDecks = scopeDeckIds === null ? decks : decks.filter((d) => scopeDeckIds.includes(d.id));

    const planScoped = scope === 'plan' && hasPlan;
    const newDoneToday = planProgress?.studiedToday ?? 0;
    const planNewTarget = effectiveNewPerDay ?? 0;
    const globalNewRemaining = planScoped ? Math.max(0, planNewTarget - newDoneToday) : null;

    let unseenNew = 0;
    const deckCounts = scopedDecks.map((deck) => {
        const s = byDeck.get(deck.id);
        unseenNew += s?.newTotal ?? s?.newCount ?? 0;
        return {
            deckId: deck.id,
            newCount: s?.newCount ?? 0,
            learningCount: s?.learningCount ?? 0,
            reviewCount: s?.reviewCount ?? 0,
        };
    });
    const { totalNew, totalLearning, totalReview, reviewAllCount, perDeckActionable } =
        computeReviewAllTotals(deckCounts, globalNewRemaining);
    // The plan's budget can exceed what's actually left to introduce.
    const servedNew = Math.min(totalNew, planScoped ? unseenNew : totalNew);
    const dueCount = reviewAllCount - totalNew + servedNew;

    const isLoading = decksLoading || countsLoading;
    return {
        scope,
        hasPlan,
        planDeckIds,
        scopeDeckIds,
        scopedDecks,
        planScoped,
        newDoneToday,
        planNewTarget,
        globalNewRemaining,
        totalNew: servedNew,
        totalLearning,
        totalReview,
        dueCount,
        estMinutes: estimateMinutes(dueCount),
        perDeckActionable,
        unseenNew,
        caughtUp: !isLoading && scopedDecks.length > 0 && servedNew === 0 && totalReview === 0,
        isLoading,
    };
}
