import { describe, it, expect } from 'vitest';
import {
    deriveSyncIndicator, isServerOutdatedError, syncedAgo,
    SYNCING_SHOW_AFTER_MS, FAILURE_STREAK_THRESHOLD,
} from '../lib/syncIndicator';
import type { SyncStatus } from '../types/electron';

// SEKEL-169: status -> sidebar indicator state, with the NN/g 1 s threshold
// and the two-failures-before-offline rule.

function status(patch: Partial<SyncStatus> = {}): SyncStatus {
    return {
        state: 'idle', pending: 0, failed: 0, failedError: null, retryParkedAt: null, failureStreak: 0,
        lastSyncAt: '2026-11-29T10:00:00.000Z', lastError: null, phase: null, progress: 0,
        ...patch,
    };
}

const kind = (s: SyncStatus | null, online = true, syncingForMs = 0) =>
    deriveSyncIndicator({ status: s, online, syncingForMs }).kind;

describe('deriveSyncIndicator', () => {
    it('is hidden when sync cannot run for this account', () => {
        expect(kind(null)).toBe('hidden');
        expect(kind(status({ state: 'signed_out' }))).toBe('hidden');
        expect(kind(status({ state: 'disabled' }))).toBe('hidden');
        expect(kind(status({ state: 'unavailable' }))).toBe('hidden');
        // Even with the OS offline, a disabled sync says nothing.
        expect(kind(status({ state: 'disabled' }), false)).toBe('hidden');
    });

    it('is synced when idle with nothing parked', () => {
        expect(kind(status())).toBe('synced');
        expect(kind(status({ pending: 3 }))).toBe('synced');
    });

    it('only shows syncing after the cycle has run longer than a second', () => {
        const s = status({ state: 'syncing', phase: 'uploading' });
        expect(kind(s, true, 0)).toBe('synced');
        expect(kind(s, true, SYNCING_SHOW_AFTER_MS - 1)).toBe('synced');
        expect(kind(s, true, SYNCING_SHOW_AFTER_MS)).toBe('syncing');
    });

    it('keeps the amber state during a short sync of parked rows', () => {
        expect(kind(status({ state: 'syncing', failed: 2 }), true, 200)).toBe('attention');
    });

    it('goes offline at once when the OS says so', () => {
        expect(kind(status(), false)).toBe('offline');
        expect(kind(status({ failed: 2 }), false)).toBe('offline');
    });

    it('needs two failed cycles in a row before calling it offline', () => {
        expect(kind(status({ state: 'offline', failureStreak: 1 }))).toBe('synced');
        expect(kind(status({ state: 'offline', failureStreak: FAILURE_STREAK_THRESHOLD }))).toBe('offline');
        // The streak resets after a good cycle, so it flips straight back.
        expect(kind(status({ state: 'idle', failureStreak: 0 }))).toBe('synced');
    });

    it('needs attention when rows are parked', () => {
        const v = deriveSyncIndicator({ status: status({ failed: 3, failedError: 'value out of range for type integer' }), online: true, syncingForMs: 0 });
        expect(v.kind).toBe('attention');
        expect(v.failed).toBe(3);
        expect(v.serverOutdated).toBe(false);
    });

    it('flags rows refused for a missing column as "server needs an update"', () => {
        const v = deriveSyncIndicator({
            status: status({ failed: 1, failedError: 'column "triage_state" of relation "cards" does not exist' }),
            online: true, syncingForMs: 0,
        });
        expect(v.kind).toBe('attention');
        expect(v.serverOutdated).toBe(true);
    });

    it('treats a repeated unexpected error as attention, a single one as noise', () => {
        expect(kind(status({ state: 'error', failureStreak: 1 }))).toBe('synced');
        const v = deriveSyncIndicator({ status: status({ state: 'error', failureStreak: 2 }), online: true, syncingForMs: 0 });
        expect(v.kind).toBe('attention');
        expect(v.engineError).toBe(true);
    });
});

describe('isServerOutdatedError', () => {
    it('recognises Postgres / PostgREST schema drift', () => {
        expect(isServerOutdatedError('column "confidence" of relation "reviews" does not exist')).toBe(true);
        expect(isServerOutdatedError("Could not find the 'confidence' column of 'reviews' in the schema cache")).toBe(true);
        expect(isServerOutdatedError('function public.sync_push_v2(uuid, json) does not exist')).toBe(true);
    });

    it('leaves other rejections alone', () => {
        expect(isServerOutdatedError('value "99999999999" is out of range for type integer')).toBe(false);
        expect(isServerOutdatedError('media file missing on this device')).toBe(false);
        expect(isServerOutdatedError(null)).toBe(false);
    });
});

describe('syncedAgo', () => {
    const now = Date.parse('2026-11-29T12:00:00.000Z');
    it('says "just now" under a minute and picks a coarse unit after', () => {
        expect(syncedAgo(null, now)).toBeNull();
        expect(syncedAgo('2026-11-29T11:59:30.000Z', now)).toBeNull();
        expect(syncedAgo('2026-11-29T11:58:00.000Z', now)).toEqual({ value: 2, unit: 'minute' });
        expect(syncedAgo('2026-11-29T09:00:00.000Z', now)).toEqual({ value: 3, unit: 'hour' });
        expect(syncedAgo('2026-11-27T11:00:00.000Z', now)).toEqual({ value: 2, unit: 'day' });
    });
});
