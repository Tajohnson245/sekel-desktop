/**
 * Study plan — an implementation intention (SEKEL-166).
 *
 * "When it's 7:30 pm at the library, I'll do my SEKEL review (~20 min)."
 * If-then plans add d = .65 to goal attainment on top of goal-setting alone
 * (Gollwitzer & Sheeran 2006), and a stable time/place cue is what habits form
 * around (Lally et al. 2010). The time also becomes a study reminder.
 *
 * Storage: the time goes into the existing reminder schedule
 * (user_profiles.reminder_times, the SEKEL-160 notifications) and the whole
 * plan into user_profiles.ui_state.study_plan — synced JSON, no new column.
 *
 * Pure functions only; the hook in hooks/useStudyPlan.ts does the saving.
 */
import type { UserProfile } from '@sekel/db';

/** Preset cue chips. Each has `studyPlan.cue.<key>` (chip) and `studyPlan.cue_phrase.<key>` (sentence) strings. */
export const CUE_KEYS = ['after_breakfast', 'library', 'after_class', 'before_bed'] as const;
export type CueKey = typeof CUE_KEYS[number];

/** Session lengths offered. 45 means "45+". */
export const MINUTE_OPTIONS = [10, 20, 30, 45] as const;
export type PlanMinutes = typeof MINUTE_OPTIONS[number];

export const DEFAULT_PLAN_TIME = '19:00';
export const DEFAULT_PLAN_MINUTES: PlanMinutes = 20;
export const MAX_CUSTOM_CUE_LENGTH = 60;
/** The notifications settings allow at most this many reminder times. */
export const MAX_REMINDER_TIMES = 5;

export interface StudyPlan {
    /** Local time of day, "HH:MM" (24h). */
    time: string;
    /** A preset cue, or null. */
    cue: CueKey | null;
    /** Free-text cue the user typed instead of a preset, or null. */
    cueText: string | null;
    minutes: PlanMinutes;
    /** ISO time the plan was last saved. */
    setAt?: string;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTime(time: unknown): time is string {
    return typeof time === 'string' && TIME_RE.test(time);
}

export type PlanError = 'time' | 'cue_too_long' | 'minutes';

/** What's wrong with a plan, or null when it can be saved. */
export function validateStudyPlan(plan: Pick<StudyPlan, 'time' | 'cueText' | 'minutes'>): PlanError | null {
    if (!isValidTime(plan.time)) return 'time';
    if (plan.cueText && plan.cueText.trim().length > MAX_CUSTOM_CUE_LENGTH) return 'cue_too_long';
    if (!(MINUTE_OPTIONS as readonly number[]).includes(plan.minutes)) return 'minutes';
    return null;
}

/** Reads ui_state.study_plan defensively (it's synced JSON — trust nothing). */
export function readStudyPlan(uiState: unknown): StudyPlan | null {
    if (!uiState || typeof uiState !== 'object') return null;
    const raw = (uiState as Record<string, unknown>).study_plan;
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (!isValidTime(r.time)) return null;
    const cue = typeof r.cue === 'string' && (CUE_KEYS as readonly string[]).includes(r.cue) ? r.cue as CueKey : null;
    const cueText = typeof r.cue_text === 'string' && r.cue_text.trim() ? r.cue_text.trim().slice(0, MAX_CUSTOM_CUE_LENGTH) : null;
    const minutes = (MINUTE_OPTIONS as readonly number[]).includes(r.minutes as number) ? r.minutes as PlanMinutes : DEFAULT_PLAN_MINUTES;
    return {
        time: r.time,
        cue: cueText ? null : cue,
        cueText,
        minutes,
        setAt: typeof r.set_at === 'string' ? r.set_at : undefined,
    };
}

/** The ui_state.study_plan JSON for a plan. */
export function serializeStudyPlan(plan: StudyPlan, now: Date = new Date()): Record<string, unknown> {
    const cueText = plan.cueText?.trim() ? plan.cueText.trim().slice(0, MAX_CUSTOM_CUE_LENGTH) : null;
    return {
        time: plan.time,
        cue: cueText ? null : plan.cue,
        cue_text: cueText,
        minutes: plan.minutes,
        set_at: now.toISOString(),
    };
}

/**
 * The reminder schedule after saving a plan: the previous plan's time (if it
 * was in the list) is swapped for the new one, other reminders are kept, the
 * list stays sorted, de-duplicated and within the settings' cap.
 */
export function mergeReminderTimes(times: readonly string[], previousPlanTime: string | null, newTime: string): string[] {
    const kept = times.filter((t) => isValidTime(t) && t !== previousPlanTime && t !== newTime);
    const next = [newTime, ...kept].slice(0, MAX_REMINDER_TIMES);
    return [...new Set(next)].sort();
}

/** "19:30" → "7:30 PM" (en-US), "19:30" (de) … in the given locale. */
export function formatPlanTime(time: string, locale: string): string {
    const m = TIME_RE.exec(time);
    if (!m) return time;
    const d = new Date(2000, 0, 1, Number(m[1]), Number(m[2]));
    try {
        return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    } catch {
        return time;
    }
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** The cue as it reads inside the sentence ("at the library"), or null. */
export function cuePhrase(plan: Pick<StudyPlan, 'cue' | 'cueText'>, t: Translate): string | null {
    if (plan.cueText?.trim()) return plan.cueText.trim();
    if (plan.cue) return t(`studyPlan.cue_phrase.${plan.cue}`);
    return null;
}

/** "~20 min" or "45+ min". */
export function formatPlanDuration(minutes: PlanMinutes, t: Translate): string {
    return minutes >= 45 ? t('studyPlan.duration_long') : t('studyPlan.duration', { count: minutes });
}

/**
 * The if-then sentence: "When it's 7:30 PM at the library, I'll do my SEKEL
 * review (~20 min)." Localized through `t`; the time follows `locale`.
 */
export function formatPlanSentence(plan: Pick<StudyPlan, 'time' | 'cue' | 'cueText' | 'minutes'>, t: Translate, locale: string): string {
    const time = formatPlanTime(plan.time, locale);
    const duration = formatPlanDuration(plan.minutes, t);
    const cue = cuePhrase(plan, t);
    return cue
        ? t('studyPlan.sentence_cue', { time, cue, duration })
        : t('studyPlan.sentence', { time, duration });
}

export interface SaveStudyPlanOptions {
    /** Also add the time to the reminder schedule and turn reminders on. */
    remind: boolean;
}

/** The cue part of a plan, as the main-process reminder copy wants it. */
export function planCueFor(plan: StudyPlan | null): { cue: string | null; cueText: string | null } | null {
    if (!plan || (!plan.cue && !plan.cueText)) return null;
    return { cue: plan.cue, cueText: plan.cueText };
}

/**
 * The profile changes that save `plan` (SEKEL-166): the plan into
 * ui_state.study_plan and, when `remind`, its time into the reminder schedule
 * (replacing the previous plan's time) with reminders switched on.
 */
export function studyPlanProfileUpdates(
    profile: Pick<UserProfile, 'reminder_times' | 'notifications_enabled' | 'ui_state'> | null,
    plan: StudyPlan,
    opts: SaveStudyPlanOptions,
    now: Date = new Date(),
): Partial<UserProfile> {
    const uiState = (profile?.ui_state && typeof profile.ui_state === 'object') ? profile.ui_state : {};
    const previous = readStudyPlan(uiState);
    const updates: Partial<UserProfile> = {
        ui_state: { ...uiState, study_plan: serializeStudyPlan(plan, now) },
    };
    if (opts.remind) {
        updates.reminder_times = mergeReminderTimes(profile?.reminder_times ?? [], previous?.time ?? null, plan.time);
        updates.notifications_enabled = true;
    }
    return updates;
}

/** The time a new plan starts from: the first reminder already set, else 19:00. */
export function defaultPlanTime(profile: Pick<UserProfile, 'reminder_times'> | null): string {
    const first = profile?.reminder_times?.find(isValidTime);
    return first ?? DEFAULT_PLAN_TIME;
}
