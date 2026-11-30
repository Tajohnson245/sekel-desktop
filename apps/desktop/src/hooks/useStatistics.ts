import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
    fetchTodaySummary,
    fetchCardCountsByMaturity,
    fetchRetentionByMaturity,
    fetchSessionClassificationBreakdown,
    fetchMissedCardStats,
    fetchMissRateTrend,
    fetchTrueRetention,
    fetchDueForecast,
    fetchConfidenceCalibration,
    simulateRetentionWorkload,
    type TodaySummary,
    type CardCountsByMaturity,
    type RetentionByMaturity,
    type MissedSystemBreakdown,
    type MissedCardStats,
    type MissRateTrendPoint,
    type DateRangeDays,
} from '../lib/queries';
import type { TrueRetentionSummary, DueForecast, WorkloadResult, CalibrationSummary } from '../types/electron';
import { useUiPrefsStore } from '../stores/uiPrefsStore';

// ─────────────────────────────────────────────────────────────────
// Query Keys
// ─────────────────────────────────────────────────────────────────

export const statisticsKeys = {
    todaySummary: (userId: string) => ['statistics', 'todaySummary', userId] as const,
    cardCounts: (userId: string, deckId?: string) => ['statistics', 'cardCounts', userId, deckId] as const,
    retention: (userId: string, days?: number) => ['statistics', 'retention', userId, days] as const,
    sessionClassification: (sessionId: string) => ['statistics', 'sessionClassification', sessionId] as const,
    missedCards: (userId: string, examKey: string, days: DateRangeDays) => ['statistics', 'missedCards', userId, examKey, days] as const,
    missRateTrend: (userId: string, days: DateRangeDays) => ['statistics', 'missRateTrend', userId, days] as const,
    trueRetention: (userId: string) => ['statistics', 'trueRetention', userId] as const,
    calibration: (userId: string, days: number) => ['statistics', 'calibration', userId, days] as const,
    dueForecast: (userId: string, days: number) => ['statistics', 'dueForecast', userId, days] as const,
    workload: (userId: string, retentions: number[], newPerDay: number, paramsKey = 'default') => ['statistics', 'workload', userId, retentions.join(','), newPerDay, paramsKey] as const,
};

// ─────────────────────────────────────────────────────────────────
// Queries
// ─────────────────────────────────────────────────────────────────

export function useTodaySummary(userId: string | undefined) {
    return useQuery<TodaySummary>({
        queryKey: statisticsKeys.todaySummary(userId ?? ''),
        queryFn: () => fetchTodaySummary(userId!),
        enabled: !!userId,
        staleTime: 2 * 60 * 1000, // 2 minutes
    });
}

export function useCardCountsByMaturity(userId: string | undefined, deckId?: string) {
    return useQuery<CardCountsByMaturity>({
        queryKey: statisticsKeys.cardCounts(userId ?? '', deckId),
        queryFn: () => fetchCardCountsByMaturity(userId!, deckId),
        enabled: !!userId,
        staleTime: 5 * 60 * 1000, // 5 minutes
    });
}

export function useRetentionByMaturity(userId: string | undefined, days?: number) {
    return useQuery<RetentionByMaturity>({
        queryKey: statisticsKeys.retention(userId ?? '', days),
        queryFn: () => fetchRetentionByMaturity(userId!, days),
        enabled: !!userId,
        staleTime: 5 * 60 * 1000, // 5 minutes
    });
}

export function useSessionClassificationBreakdown(sessionId: string | null, enabled: boolean) {
    return useQuery<MissedSystemBreakdown[]>({
        queryKey: statisticsKeys.sessionClassification(sessionId ?? ''),
        queryFn: () => fetchSessionClassificationBreakdown(sessionId!),
        enabled: !!sessionId && enabled,
        staleTime: 0, // session data is immutable
    });
}

export function useMissedCardStats(
    userId: string | undefined,
    examKey: string | undefined,
    days: DateRangeDays,
) {
    return useQuery<MissedCardStats>({
        queryKey: statisticsKeys.missedCards(userId ?? '', examKey ?? '', days),
        queryFn: () => fetchMissedCardStats(userId!, examKey!, days),
        enabled: !!userId && !!examKey,
        staleTime: 10 * 60 * 1000, // 10 minutes
    });
}

export function useMissRateTrend(userId: string | undefined, days: DateRangeDays) {
    return useQuery<MissRateTrendPoint[]>({
        queryKey: statisticsKeys.missRateTrend(userId ?? '', days),
        queryFn: () => fetchMissRateTrend(userId!, days),
        enabled: !!userId,
        staleTime: 5 * 60 * 1000, // 5 minutes
    });
}

/** True retention (Anki-style) for the last 30 days and the last six months. */
export function useTrueRetention(userId: string | undefined) {
    return useQuery<TrueRetentionSummary>({
        queryKey: statisticsKeys.trueRetention(userId ?? ''),
        queryFn: () => fetchTrueRetention(userId!, 6),
        enabled: !!userId,
        staleTime: 5 * 60 * 1000,
    });
}

/** Confidence calibration (SEKEL-168) over the last `days` days. */
export function useConfidenceCalibration(userId: string | undefined, days: number) {
    return useQuery<CalibrationSummary>({
        queryKey: statisticsKeys.calibration(userId ?? '', days),
        queryFn: () => fetchConfidenceCalibration(userId!, days),
        enabled: !!userId,
        staleTime: 5 * 60 * 1000,
        placeholderData: keepPreviousData,
    });
}

/** Due forecast for the next `days` days, overdue cards on today. */
export function useDueForecast(userId: string | undefined, days = 30) {
    return useQuery<DueForecast>({
        queryKey: statisticsKeys.dueForecast(userId ?? '', days),
        queryFn: () => fetchDueForecast(userId!, days),
        enabled: !!userId,
        staleTime: 2 * 60 * 1000,
    });
}

/**
 * Simulated reviews/day over the next 30 days for each retention (main
 * process, cached there), with the user's personalized FSRS parameters when
 * they have them (SEKEL-170). Keeps the previous result while a new one loads
 * so the preview doesn't flicker as the slider moves.
 */
export function useWorkloadPreview(userId: string | undefined, retentions: number[], newPerDay: number) {
    const personalized = useUiPrefsStore((s) => s.personalizedFsrs);
    const w = personalized?.w ?? null;
    return useQuery<WorkloadResult[]>({
        queryKey: statisticsKeys.workload(userId ?? '', retentions, newPerDay, personalized?.created_at ?? 'default'),
        queryFn: () => simulateRetentionWorkload(userId!, retentions, { newPerDay, days: 30, w }),
        enabled: !!userId && retentions.length > 0,
        staleTime: 5 * 60 * 1000,
        placeholderData: keepPreviousData,
    });
}
