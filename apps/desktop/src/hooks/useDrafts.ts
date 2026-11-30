/**
 * TanStack Query hooks for card_drafts operations.
 *
 * There is no cap on drafts any more (SEKEL-165): the old 5-draft limit made
 * review tedious enough that people skipped it. Every AI generation run lands
 * here, and the review screen (components/Drafts/DraftReview) scales with
 * batch accept / reject and keyboard flow instead.
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
    fetchDrafts,
    saveDraft,
    saveDrafts,
    updateDraft,
    deleteDrafts,
    acceptDrafts,
} from '../lib/draftQueries';
import type { DraftCardInsert } from '../lib/types';
import { useAuthStore } from '../stores/authStore';
import { deckKeys } from './useDecks';
import { noteKeys } from './useNotes';

export const draftKeys = {
    all: ['drafts'] as const,
};

export function useDrafts() {
    const userId = useAuthStore((s) => s.user?.id);
    return useQuery({
        queryKey: draftKeys.all,
        queryFn: () => fetchDrafts(userId!),
        enabled: !!userId,
    });
}

export function useSaveDraft() {
    const queryClient = useQueryClient();
    const userId = useAuthStore((s) => s.user?.id);
    return useMutation({
        mutationFn: (draft: DraftCardInsert) => saveDraft(userId!, draft),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: draftKeys.all }),
    });
}

/** Saves a whole generation run (or restores rejected drafts on undo). */
export function useSaveDrafts() {
    const queryClient = useQueryClient();
    const userId = useAuthStore((s) => s.user?.id);
    return useMutation({
        mutationFn: (drafts: DraftCardInsert[]) => saveDrafts(userId!, drafts),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: draftKeys.all }),
    });
}

export function useUpdateDraft() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, updates }: { id: string; updates: Partial<{ front: string; back: string }> }) =>
            updateDraft(id, updates),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: draftKeys.all }),
    });
}

export function useDeleteDrafts() {
    const queryClient = useQueryClient();
    const userId = useAuthStore((s) => s.user?.id);
    return useMutation({
        mutationFn: (ids: string[]) => deleteDrafts(userId!, ids),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: draftKeys.all }),
    });
}

/** Accepts drafts into a deck (format + source link carried over). */
export function useAcceptDrafts() {
    const queryClient = useQueryClient();
    const userId = useAuthStore((s) => s.user?.id);
    return useMutation({
        mutationFn: ({ ids, deckId }: { ids: string[]; deckId: string }) => acceptDrafts(userId!, ids, deckId),
        onSuccess: (_data, { deckId }) => {
            queryClient.invalidateQueries({ queryKey: draftKeys.all });
            queryClient.invalidateQueries({ queryKey: noteKeys.byDeck(deckId) });
            // Every ['decks', …] query: stats, due cards, sidebar counts.
            queryClient.invalidateQueries({ queryKey: deckKeys.all });
        },
    });
}
