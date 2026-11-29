/**
 * SEKEL-169: what the sidebar sync indicator shows, as a pure function of the
 * engine status, the browser's online flag and how long a cycle has run.
 *
 * Local-first rules (Ink & Switch): the network is optional, so nothing here
 * blocks or alarms. Response-time rules (NN/g): no indicator for work under
 * ~1 s, so "syncing" only appears once a cycle has run longer than that.
 * Offline needs two failed cycles in a row (or the OS saying so), so a single
 * dropped request doesn't flip the indicator back and forth.
 */
import type { SyncStatus } from '../types/electron';

export type SyncIndicatorKind = 'hidden' | 'synced' | 'syncing' | 'offline' | 'attention';

/** Show "syncing" only after a cycle has run this long. */
export const SYNCING_SHOW_AFTER_MS = 1000;
/** Failed cycles in a row before the indicator says offline / problem. */
export const FAILURE_STREAK_THRESHOLD = 2;
/** The screen-reader announcement waits for the state to settle this long. */
export const ANNOUNCE_SETTLE_MS = 1500;

export interface SyncIndicatorInput {
    status: SyncStatus | null;
    /** navigator.onLine, kept current by online / offline events. */
    online: boolean;
    /** How long the engine has been in 'syncing' without a break (0 when it isn't). */
    syncingForMs: number;
}

export interface SyncIndicatorView {
    kind: SyncIndicatorKind;
    pending: number;
    failed: number;
    lastSyncAt: string | null;
    /** Parked rows look like the server is missing a column / function this app version uses. */
    serverOutdated: boolean;
    /** The engine keeps hitting an unexpected (non-network) error. */
    engineError: boolean;
}

/**
 * Hidden while sync can't run for this account: signed out, the server switch
 * off (a staged rollout the user can't change, so a permanent "Sync off" would
 * be noise), or a server without the sync API. Snapshot backups still run.
 */
const HIDDEN_STATES = new Set<SyncStatus['state']>(['signed_out', 'disabled', 'unavailable']);

/**
 * Errors Postgres / PostgREST give when a client sends a column or calls a
 * function the server doesn't have yet (migrations not deployed).
 */
const SCHEMA_DRIFT = /(column .+ does not exist|could not find the .+ column|schema cache|function .+ does not exist|42703|PGRST204|PGRST202)/i;

export function isServerOutdatedError(message: string | null | undefined): boolean {
    return !!message && SCHEMA_DRIFT.test(message);
}

export function deriveSyncIndicator({ status, online, syncingForMs }: SyncIndicatorInput): SyncIndicatorView {
    const base = {
        pending: status?.pending ?? 0,
        failed: status?.failed ?? 0,
        lastSyncAt: status?.lastSyncAt ?? null,
        serverOutdated: isServerOutdatedError(status?.failedError),
        engineError: false,
    };
    if (!status || HIDDEN_STATES.has(status.state)) return { ...base, kind: 'hidden' };

    const settledFailure = (status.failureStreak ?? 0) >= FAILURE_STREAK_THRESHOLD;
    if (!online || (status.state === 'offline' && settledFailure)) return { ...base, kind: 'offline' };
    if (status.state === 'syncing' && syncingForMs >= SYNCING_SHOW_AFTER_MS) return { ...base, kind: 'syncing' };
    if (status.state === 'error' && settledFailure) return { ...base, kind: 'attention', engineError: true };
    if (base.failed > 0) return { ...base, kind: 'attention' };
    return { ...base, kind: 'synced' };
}

/** Coarse "how long ago" for the tooltip; null under a minute ("just now"). */
export function syncedAgo(lastSyncAt: string | null, now: number): { value: number; unit: 'minute' | 'hour' | 'day' } | null {
    if (!lastSyncAt) return null;
    const ms = now - Date.parse(lastSyncAt);
    if (!Number.isFinite(ms) || ms < 60_000) return null;
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 60) return { value: minutes, unit: 'minute' };
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return { value: hours, unit: 'hour' };
    return { value: Math.floor(hours / 24), unit: 'day' };
}
