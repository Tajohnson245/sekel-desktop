import { useCallback } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useProfileStore } from '../stores/profileStore';
import {
    DEFAULT_PLAN_MINUTES,
    defaultPlanTime,
    planCueFor,
    readStudyPlan,
    studyPlanProfileUpdates,
    type SaveStudyPlanOptions,
    type StudyPlan,
} from '../lib/studyPlan';

export function useStudyPlan() {
    const userId = useAuthStore((s) => s.user?.id ?? '');
    const profile = useProfileStore((s) => s.profile);
    const upsertProfile = useProfileStore((s) => s.upsertProfile);
    const plan = readStudyPlan(profile?.ui_state);

    const save = useCallback(async (next: StudyPlan, opts: SaveStudyPlanOptions) => {
        if (!userId) return;
        const current = useProfileStore.getState().profile;
        const updates = studyPlanProfileUpdates(current, next, opts);
        await upsertProfile(userId, updates);
        const saved = useProfileStore.getState().profile;
        window.electronAPI?.notify?.configure({
            userId,
            enabled: saved?.notifications_enabled ?? updates.notifications_enabled ?? false,
            reminderTimes: saved?.reminder_times ?? updates.reminder_times ?? [],
            planCue: planCueFor(next),
        });
    }, [userId, upsertProfile]);

    return {
        plan,
        defaults: {
            time: defaultPlanTime(profile),
            cue: null,
            cueText: null,
            minutes: DEFAULT_PLAN_MINUTES,
        } satisfies StudyPlan,
        remindersOn: profile?.notifications_enabled ?? false,
        save,
    };
}
