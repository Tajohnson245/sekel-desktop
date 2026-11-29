// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

// SEKEL-166: time to first review — measured locally, reported as a Sentry
// breadcrumb + log line, never for accounts that had already studied.

const h = vi.hoisted(() => ({ addBreadcrumb: vi.fn(), info: vi.fn() }));
vi.mock('@sentry/electron/renderer', () => ({ addBreadcrumb: h.addBreadcrumb }));
vi.mock('@sekel/observability', () => ({
    createLogger: () => ({ info: h.info, warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
    consoleTransport: {},
}));

import { readActivation, recordFirstSeen, recordReviewForActivation, timeToFirstReview } from '../lib/activation';

beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
});

describe('timeToFirstReview', () => {
    it('measures from first launch and from signup', () => {
        const d = timeToFirstReview(
            { firstSeenAt: '2026-11-29T10:00:00.000Z', signupAt: '2026-11-29T09:58:00.000Z' },
            new Date('2026-11-29T10:01:30.000Z'),
        );
        expect(d).toEqual({ sinceFirstSeenMs: 90_000, sinceSignupMs: 210_000 });
    });
    it('copes with an unknown signup time', () => {
        expect(timeToFirstReview({ firstSeenAt: '2026-11-29T10:00:00.000Z', signupAt: null }, new Date('2026-11-29T10:00:05.000Z')))
            .toEqual({ sinceFirstSeenMs: 5000, sinceSignupMs: null });
    });
});

describe('recording', () => {
    it('logs the first review once, for a new account', () => {
        recordFirstSeen('u1', { signupAt: '2026-11-29T09:59:00.000Z', hasReviews: false, now: new Date('2026-11-29T10:00:00.000Z') });
        const first = recordReviewForActivation('u1', new Date('2026-11-29T10:02:00.000Z'));
        expect(first).toEqual({ sinceFirstSeenMs: 120_000, sinceSignupMs: 180_000 });
        expect(h.info).toHaveBeenCalledWith('time to first review', { timeToFirstReviewSec: 120, sinceSignupSec: 180 });
        expect(h.addBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({ category: 'activation', message: 'first review' }));
        expect(readActivation('u1')?.firstReviewAt).toBe('2026-11-29T10:02:00.000Z');

        expect(recordReviewForActivation('u1', new Date('2026-11-29T10:03:00.000Z'))).toBeNull();
        expect(h.info).toHaveBeenCalledTimes(1);
    });

    it('keeps the first launch time on later launches', () => {
        recordFirstSeen('u1', { hasReviews: false, now: new Date('2026-11-29T10:00:00.000Z') });
        recordFirstSeen('u1', { hasReviews: false, now: new Date('2026-11-30T10:00:00.000Z') });
        expect(readActivation('u1')?.firstSeenAt).toBe('2026-11-29T10:00:00.000Z');
    });

    it('never reports for accounts that already had reviews, or before first launch was seen', () => {
        expect(recordReviewForActivation('u2')).toBeNull();
        recordFirstSeen('u3', { hasReviews: true });
        expect(recordReviewForActivation('u3')).toBeNull();
        expect(h.info).not.toHaveBeenCalled();
    });
});
