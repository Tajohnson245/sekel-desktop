/**
 * Time to first review (SEKEL-166) — the activation metric for onboarding:
 * how long from signing up / first opening SEKEL until the first card is
 * graded. Kept on this device (localStorage, per user) and reported as a
 * Sentry breadcrumb plus a log line through the existing observability
 * helpers. No analytics vendor, no new server column.
 */
import * as Sentry from '@sentry/electron/renderer';
import { createLogger, consoleTransport } from '@sekel/observability';

const log = createLogger({ module: 'activation', transports: [consoleTransport] });

const key = (userId: string) => `sekel:activation:${userId}`;

export interface ActivationRecord {
    /** First time this account opened SEKEL on this device. */
    firstSeenAt: string;
    /** Account creation time (Supabase auth), when known. */
    signupAt: string | null;
    /** First review ever, once it happened. */
    firstReviewAt: string | null;
    /** The account already had reviews when tracking started — nothing to measure. */
    preExisting: boolean;
}

export interface TimeToFirstReview {
    sinceFirstSeenMs: number;
    sinceSignupMs: number | null;
}

/** Pure: the durations for a record whose first review just landed at `at`. */
export function timeToFirstReview(record: Pick<ActivationRecord, 'firstSeenAt' | 'signupAt'>, at: Date): TimeToFirstReview {
    const since = (iso: string | null) => {
        if (!iso) return null;
        const ms = at.getTime() - Date.parse(iso);
        return Number.isFinite(ms) ? Math.max(0, ms) : null;
    };
    return { sinceFirstSeenMs: since(record.firstSeenAt) ?? 0, sinceSignupMs: since(record.signupAt) };
}

export function readActivation(userId: string): ActivationRecord | null {
    try {
        const raw = localStorage.getItem(key(userId));
        return raw ? JSON.parse(raw) as ActivationRecord : null;
    } catch {
        return null;
    }
}

function writeActivation(userId: string, record: ActivationRecord): void {
    try { localStorage.setItem(key(userId), JSON.stringify(record)); } catch { /* ignore */ }
}

/**
 * Called once the shell knows whether the account has any reviews. Starts the
 * clock for a new account; an account that already studied is marked
 * pre-existing so upgrading users don't report a bogus "first review".
 */
export function recordFirstSeen(userId: string, opts: { signupAt?: string | null; hasReviews: boolean; now?: Date }): ActivationRecord {
    const existing = readActivation(userId);
    if (existing) return existing;
    const record: ActivationRecord = {
        firstSeenAt: (opts.now ?? new Date()).toISOString(),
        signupAt: opts.signupAt ?? null,
        firstReviewAt: null,
        preExisting: opts.hasReviews,
    };
    writeActivation(userId, record);
    if (!record.preExisting) {
        Sentry.addBreadcrumb({ category: 'activation', message: 'first launch', level: 'info', data: { signupAt: record.signupAt } });
    }
    return record;
}

/**
 * Called after every successful rating; only the first one for a tracked
 * account does anything. Returns the measured durations (or null).
 */
export function recordReviewForActivation(userId: string, now: Date = new Date()): TimeToFirstReview | null {
    const record = readActivation(userId);
    if (!record || record.preExisting || record.firstReviewAt) return null;
    const durations = timeToFirstReview(record, now);
    writeActivation(userId, { ...record, firstReviewAt: now.toISOString() });
    const data = {
        timeToFirstReviewSec: Math.round(durations.sinceFirstSeenMs / 1000),
        sinceSignupSec: durations.sinceSignupMs === null ? null : Math.round(durations.sinceSignupMs / 1000),
    };
    Sentry.addBreadcrumb({ category: 'activation', message: 'first review', level: 'info', data });
    log.info('time to first review', data);
    return durations;
}
