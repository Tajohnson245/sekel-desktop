/**
 * Personalized FSRS parameters (SEKEL-170) — renderer side: history status,
 * the optimize job (shared by the Settings card and the monthly background
 * re-optimize) and what an outcome does to the saved parameters.
 */
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { queryClient } from '../lib/queryClient';
import { useUiPrefsStore } from '../stores/uiPrefsStore';
import { toSavedPersonalized, type Eligibility } from '../lib/fsrsPersonalization';
import type { OptimizeOutcome, OptimizeProgress } from '../main/fsrs/optimizerCore';

export const fsrsKeys = {
    status: (userId: string) => ['fsrs', 'status', userId] as const,
};

export function useFsrsStatus(userId: string | undefined) {
    return useQuery<Eligibility>({
        queryKey: fsrsKeys.status(userId ?? ''),
        queryFn: () => window.electronAPI.fsrs.status(userId!),
        enabled: !!userId,
        staleTime: 60_000,
    });
}

interface FsrsJobState {
    running: boolean;
    progress: OptimizeProgress | null;
    /** The last finished job (null while none / running). */
    outcome: OptimizeOutcome | null;
    error: string | null;
    /** Whether the last job was the background re-optimize. */
    background: boolean;
}

export const useFsrsJobStore = create<FsrsJobState>(() => ({
    running: false, progress: null, outcome: null, error: null, background: false,
}));

/**
 * Runs the optimizer for the user and applies the outcome: an adopted fit
 * becomes the saved parameters; a not-better result from the background
 * re-optimize only records that it checked (so it waits another month).
 */
export async function runFsrsOptimization(userId: string, opts: { background?: boolean } = {}): Promise<OptimizeOutcome | null> {
    if (useFsrsJobStore.getState().running) return null;
    useFsrsJobStore.setState({ running: true, progress: { phase: 'preparing', fraction: 0 }, outcome: null, error: null, background: !!opts.background });
    const off = window.electronAPI.fsrs.onProgress((progress) => useFsrsJobStore.setState({ progress }));
    try {
        const outcome = await window.electronAPI.fsrs.optimize(userId);
        const prefs = useUiPrefsStore.getState();
        if (outcome.status === 'adopted') {
            const saved = toSavedPersonalized(outcome);
            if (saved) prefs.setPersonalizedFsrs(saved);
        } else if (opts.background && prefs.personalizedFsrs) {
            prefs.setPersonalizedFsrs({ ...prefs.personalizedFsrs, checked_at: new Date().toISOString() });
        }
        useFsrsJobStore.setState({ running: false, progress: null, outcome });
        void queryClient.invalidateQueries({ queryKey: ['statistics', 'workload'] });
        void queryClient.invalidateQueries({ queryKey: ['fsrs'] });
        return outcome;
    } catch (err) {
        useFsrsJobStore.setState({ running: false, progress: null, error: err instanceof Error ? err.message : String(err) });
        return null;
    } finally {
        off();
    }
}
