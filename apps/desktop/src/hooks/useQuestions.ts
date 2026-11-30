/**
 * TanStack Query hooks for the question bank (SEKEL-172).
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { QuestionAttemptInsert, QuestionInsert } from '@sekel/db';
import { useAuthStore } from '../stores/authStore';

export const questionKeys = {
    all: ['questions'] as const,
    list: (status: 'draft' | 'active') => ['questions', 'list', status] as const,
    summary: ['questions', 'summary'] as const,
    history: (days: number | null) => ['questions', 'history', days] as const,
};

const api = () => window.electronAPI.questions;

export function useQuestionDrafts() {
    const userId = useAuthStore((s) => s.user?.id);
    return useQuery({
        queryKey: questionKeys.list('draft'),
        queryFn: () => api().list(userId!, 'draft'),
        enabled: !!userId && !!window.electronAPI?.questions,
    });
}

export function useBankQuestions() {
    const userId = useAuthStore((s) => s.user?.id);
    return useQuery({
        queryKey: questionKeys.list('active'),
        queryFn: () => api().list(userId!, 'active'),
        enabled: !!userId && !!window.electronAPI?.questions,
    });
}

export function useQuestionBankSummary() {
    const userId = useAuthStore((s) => s.user?.id);
    return useQuery({
        queryKey: questionKeys.summary,
        queryFn: () => api().summary(userId!),
        enabled: !!userId && !!window.electronAPI?.questions,
    });
}

export function useQuestionHistory(days: number | null) {
    const userId = useAuthStore((s) => s.user?.id);
    return useQuery({
        queryKey: questionKeys.history(days),
        queryFn: () => api().history(userId!, days),
        enabled: !!userId && !!window.electronAPI?.questions,
    });
}

function useInvalidate() {
    const qc = useQueryClient();
    return () => qc.invalidateQueries({ queryKey: questionKeys.all });
}

export function useSaveQuestions() {
    const userId = useAuthStore((s) => s.user?.id);
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (inserts: QuestionInsert[]) => api().save(userId!, inserts),
        onSuccess: invalidate,
    });
}

export function useAcceptQuestionDrafts() {
    const userId = useAuthStore((s) => s.user?.id);
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: ({ ids, deckId }: { ids: string[]; deckId: string }) => api().acceptDrafts(userId!, ids, deckId),
        onSuccess: invalidate,
    });
}

export function useDeleteQuestions() {
    const userId = useAuthStore((s) => s.user?.id);
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (ids: string[]) => api().delete(userId!, ids),
        onSuccess: invalidate,
    });
}

export function useRecordAttempts() {
    const userId = useAuthStore((s) => s.user?.id);
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (attempts: QuestionAttemptInsert[]) => api().recordAttempts(userId!, attempts),
        onSuccess: invalidate,
    });
}
