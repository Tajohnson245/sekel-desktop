/**
 * Desktop Notifications — IPC handlers + scheduler
 *
 * Three notification types:
 *   1. Study reminder — fires at user-configured times. Copy rotates among
 *      localized variants (never one of the last two used), is suppressed while
 *      a study session is open, and backs off for users who keep ignoring it
 *      (see lib/notificationPolicy). Never mentions a lost streak.
 *   2. Study Streak — triggered from renderer after a study session completes
 *   3. Threshold Shift — fires once when the user crosses a yield-multiplier tier
 *
 * All copy is rendered in main through main/i18nMain, in the language the
 * renderer last reported via `notify:setLanguage`.
 */

import { Notification, BrowserWindow } from 'electron';
import Store from 'electron-store';
import { instrumentedHandle, createLogger, consoleTransport } from '@sekel/observability';
import { fetchAllDueCardsCount, fetchUserReviewHistory } from '../main/db/service';
import { getDb } from '../main/db/index';
import { daysUntilExamLocal } from '../lib/planMath';
import { localDateKey } from '../lib/localDate';
import { computeStreak } from '../lib/streak';
import {
    INITIAL_REMINDER_STATE,
    decideReminder,
    evaluateEngagement,
    isSessionActive,
    pickVariant,
    recordSent,
    rememberVariant,
    type ReminderState,
    type ReminderType,
} from '../lib/notificationPolicy';
import { setMainLanguage, tMain } from '../main/i18nMain';

const log = createLogger({ module: 'notifications', transports: [consoleTransport] });

// ── Copy ─────────────────────────────────────────────────────────────────────

/** Number of localized variants per reminder type (keys notifications.<type>.v<i>_*). */
export const VARIANT_COUNTS: Record<ReminderType, number> = {
    due: 6,
    streak: 6,
    digest: 5,
    celebrate: 5,
};

export function renderVariant(type: ReminderType, index: number, count: number): { title: string; body: string } {
    return {
        title: tMain(`notifications.${type}.v${index}_title`, { count }),
        body: tMain(`notifications.${type}.v${index}_body`, { count }),
    };
}

/** The study plan's cue (SEKEL-166): a preset key or the user's own words. */
export interface PlanCue {
    cue: string | null;
    cueText: string | null;
}

/** Accepts only a well-formed cue from the renderer; anything else → null. */
export function sanitizePlanCue(raw: unknown): PlanCue | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const cue = typeof r.cue === 'string' && /^[a-z_]{1,32}$/.test(r.cue) ? r.cue : null;
    const cueText = typeof r.cueText === 'string' && r.cueText.trim() ? r.cueText.trim().slice(0, 60) : null;
    return cue || cueText ? { cue, cueText } : null;
}

/**
 * A due reminder for someone with a study plan names their cue ("Time for
 * your review at the library — 12 cards are waiting."): the reminder echoes
 * the if-then plan instead of a generic nudge. Null = use the variant's body.
 */
export function planReminderBody(type: ReminderType, count: number, planCue: PlanCue | null): string | null {
    if (type !== 'due' || !planCue) return null;
    const cue = planCue.cueText ?? (planCue.cue ? tMain(`studyPlan.cue_phrase.${planCue.cue}`) : null);
    if (!cue) return null;
    return tMain('notifications.plan_due_body', { count, cue });
}

// ── State ────────────────────────────────────────────────────────────────────

let schedulerInterval: ReturnType<typeof setInterval> | null = null;
let lastFiredMinute = ''; // prevents firing multiple times in the same minute
let currentUserId: string | null = null;
let currentReminderTimes: string[] = [];
let notificationsEnabled = false;
/** The signed-in user's study-plan cue for the reminder copy (SEKEL-166). */
let currentPlanCue: PlanCue | null = null;
/** ms timestamp a study session opened in the renderer, or null. */
let sessionActiveSince: number | null = null;
/** Focus mode is on (SEKEL-167): no SEKEL notification interrupts it. */
let notificationsMuted = false;

/** Focus mode holds back every SEKEL notification (reminders, streak, threshold shift). */
export function setNotificationsMuted(muted: boolean): void {
    notificationsMuted = muted;
}

interface PersistedNotifyState {
    language: string;
    /** Back-off + rotation state per user id. */
    reminders: Record<string, ReminderState>;
}

// Lazily created — this module is imported before app.whenReady.
let _store: Store<PersistedNotifyState> | undefined;
function store(): Store<PersistedNotifyState> {
    if (!_store) {
        _store = new Store<PersistedNotifyState>({
            name: 'notifications',
            defaults: { language: 'en', reminders: {} },
        });
        setMainLanguage(_store.get('language', 'en'));
    }
    return _store;
}

function loadReminderState(userId: string): ReminderState {
    const all = store().get('reminders', {});
    return { ...INITIAL_REMINDER_STATE, ...(all[userId] ?? {}) };
}

function saveReminderState(userId: string, state: ReminderState) {
    const all = store().get('reminders', {});
    store().set('reminders', { ...all, [userId]: state });
}

function lastStudyAt(userId: string): string | null {
    const row = getDb().prepare('SELECT MAX(review_time) AS t FROM reviews WHERE user_id = ?').get(userId) as { t: string | null } | undefined;
    return row?.t ?? null;
}

function streakFor(userId: string) {
    const history = fetchUserReviewHistory(userId, 365);
    return computeStreak(history.map(h => h.date), localDateKey(new Date()));
}

function showNotification(title: string, body: string) {
    if (notificationsMuted) {
        log.info('Notification held back: focus mode is on');
        return;
    }
    const notification = new Notification({ title, body, silent: false });
    notification.on('click', () => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win) {
            win.show();
            win.focus();
        }
    });
    notification.show();
}

// ── Scheduler ────────────────────────────────────────────────────────────────

/**
 * Run one reminder slot for `userId` at `now`. Exported (with an optional
 * `show` sink) so it can be exercised without the wall-clock trigger.
 */
export function runReminder(
    userId: string,
    now: Date,
    show: (title: string, body: string) => void = showNotification,
    planCue: PlanCue | null = currentPlanCue,
) {
    let state = evaluateEngagement(loadReminderState(userId), now, lastStudyAt(userId));
    const dueCount = fetchAllDueCardsCount(userId);
    const streak = streakFor(userId);
    const decision = decideReminder({
        state,
        now,
        dueCount,
        sessionActive: isSessionActive(sessionActiveSince, now.getTime()),
        // "Keep it going" copy only for a live streak; a broken one is never mentioned.
        streakPending: streak.status === 'pending' && streak.current >= 2,
    });

    if (decision.send && decision.type) {
        const type = decision.type;
        const variant = pickVariant(VARIANT_COUNTS[type], state.recentVariants[type] ?? []);
        const count = type === 'streak' ? streak.current : dueCount;
        const copy = renderVariant(type, variant, count);
        copy.body = planReminderBody(type, count, planCue) ?? copy.body;
        show(copy.title, copy.body);
        state = recordSent(state, now, type, variant);
        log.info('reminder sent', { type, variant, tier: decision.tier, ignored: state.ignoredCount, title: copy.title, body: copy.body });
    } else {
        log.info('reminder skipped', { reason: decision.reason, tier: decision.tier, ignored: state.ignoredCount });
    }
    saveReminderState(userId, state);
    return { decision, state };
}

function checkAndNotify() {
    if (!notificationsEnabled || !currentUserId || currentReminderTimes.length === 0) return;

    const now = new Date();
    const currentMinute = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    // Already fired this minute
    if (currentMinute === lastFiredMinute) return;

    // Check if current time matches any reminder
    if (!currentReminderTimes.includes(currentMinute)) return;

    lastFiredMinute = currentMinute;

    try {
        runReminder(currentUserId, now);
    } catch {
        // DB may not be initialized yet — skip silently
    }
}

function startScheduler() {
    if (schedulerInterval) return;
    // Check every 30 seconds — lightweight, catches the minute window reliably
    schedulerInterval = setInterval(checkAndNotify, 30_000);
}

function stopScheduler() {
    if (schedulerInterval) {
        clearInterval(schedulerInterval);
        schedulerInterval = null;
    }
}

// ── IPC Handlers ─────────────────────────────────────────────────────────────

export function setupNotificationHandlers() {
    // Update scheduler config when profile settings change
    instrumentedHandle('notify:configure', (_e, config: {
        userId: string;
        enabled: boolean;
        reminderTimes: string[];
        /** Omitted = keep the current cue; null = no cue. */
        planCue?: PlanCue | null;
    }) => {
        if (config.userId !== currentUserId) currentPlanCue = null;
        if (config.planCue !== undefined) currentPlanCue = sanitizePlanCue(config.planCue);
        currentUserId = config.userId;
        notificationsEnabled = config.enabled;
        currentReminderTimes = config.reminderTimes;
        lastFiredMinute = ''; // reset so new times can fire

        if (notificationsEnabled && currentReminderTimes.length > 0) {
            startScheduler();
        } else {
            stopScheduler();
        }
    });

    // The renderer's UI language — notification copy follows it.
    instrumentedHandle('notify:setLanguage', (_e, language: string) => {
        const lng = setMainLanguage(language);
        store().set('language', lng);
        return lng;
    });

    // A study session opened / closed in the renderer. Reminders are held back
    // while one is open (with a staleness cap in case the renderer died).
    instrumentedHandle('notify:sessionActive', (_e, active: boolean) => {
        sessionActiveSince = active ? Date.now() : null;
    });

    // Show a study streak notification (called from renderer after session complete)
    instrumentedHandle('notify:streak', (_e, userId: string) => {
        try {
            const streak = streakFor(userId);

            if (streak.current >= 2) {
                const reminders = loadReminderState(userId);
                const variant = pickVariant(VARIANT_COUNTS.celebrate, reminders.recentVariants.celebrate ?? []);
                const copy = renderVariant('celebrate', variant, streak.current);
                showNotification(copy.title, copy.body);
                saveReminderState(userId, rememberVariant(reminders, 'celebrate', variant));
            }

            return streak.current;
        } catch {
            return 0;
        }
    });

    // Generic localized notification — called by the renderer at the end of
    // long-running pipeline steps (upload parse, document analysis, AI card
    // generation) so users get a system-level signal that the work finished.
    // Fires unconditionally; users who don't want them can mute Sekel in OS
    // notification settings. (Earlier version skipped when the window was
    // focused, which suppressed notifications during normal testing.)
    instrumentedHandle('notify:show', (_e, payload: { title: string; body: string }) => {
        showNotification(payload.title, payload.body);
    });

    // Check for yield-multiplier threshold crossing on session start
    instrumentedHandle('notify:threshold-shift', (_e, userId: string) => {
        try {
            return checkThresholdShift(userId);
        } catch {
            return { shifted: false, multiplier: 1.0, daysUntilExam: null };
        }
    });
}

// ── Threshold Shift ─────────────────────────────────────────────────────────

const EXAM_DATE_SENTINEL = '9999-12-31';

function computeMultiplier(
    examDate: string,
    sessionMode: string,
): { multiplier: number; daysUntilExam: number | null } {
    if (examDate === EXAM_DATE_SENTINEL) return { multiplier: 1.0, daysUntilExam: null };

    if (sessionMode === 'triage') {
        return { multiplier: 2.5, daysUntilExam: daysUntilExamLocal(examDate) };
    }
    if (sessionMode === 'mixed') {
        return { multiplier: 1.0, daysUntilExam: null };
    }

    // Whole LOCAL calendar days (0 = exam day) — see daysUntilExamLocal.
    const daysUntilExam = daysUntilExamLocal(examDate);
    let multiplier = 1.0;
    if (daysUntilExam < 7)        multiplier = 2.5;
    else if (daysUntilExam < 30)  multiplier = 2.0;
    else if (daysUntilExam < 90)  multiplier = 1.5;
    else if (daysUntilExam <= 180) multiplier = 1.2;

    return { multiplier, daysUntilExam };
}

interface ThresholdShiftResult {
    shifted: boolean;
    multiplier: number;
    daysUntilExam: number | null;
}

/** Multiplier → notifications.threshold.<key>_title / _body. */
const THRESHOLD_KEYS: Record<number, string> = {
    2.5: 'final_sprint',
    2.0: 'crunch_time',
    1.5: 'getting_closer',
    1.2: 'exam_awareness',
};

function checkThresholdShift(userId: string): ThresholdShiftResult {
    const db = getDb();
    const row = db.prepare(`
        SELECT exam_date, session_mode, last_notified_threshold
        FROM user_exam_profiles
        WHERE user_id = ? AND is_primary = 1
    `).get(userId) as { exam_date: string; session_mode: string; last_notified_threshold: number | null } | undefined;

    if (!row || row.exam_date === EXAM_DATE_SENTINEL) {
        return { shifted: false, multiplier: 1.0, daysUntilExam: null };
    }

    const { multiplier, daysUntilExam } = computeMultiplier(row.exam_date, row.session_mode);
    const result: ThresholdShiftResult = { shifted: false, multiplier, daysUntilExam };

    // First run: seed the threshold without notifying
    if (row.last_notified_threshold === null) {
        db.prepare(
            'UPDATE user_exam_profiles SET last_notified_threshold = ?, updated_at = ? WHERE user_id = ? AND is_primary = 1'
        ).run(multiplier, new Date().toISOString(), userId);
        return result;
    }

    // Threshold crossed upward — fire notification
    if (multiplier > row.last_notified_threshold) {
        const key = THRESHOLD_KEYS[multiplier];
        if (key) {
            showNotification(
                tMain(`notifications.threshold.${key}_title`),
                tMain(`notifications.threshold.${key}_body`),
            );
        }

        db.prepare(
            'UPDATE user_exam_profiles SET last_notified_threshold = ?, updated_at = ? WHERE user_id = ? AND is_primary = 1'
        ).run(multiplier, new Date().toISOString(), userId);
        result.shifted = true;
    }

    return result;
}
