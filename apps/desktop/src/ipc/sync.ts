import { instrumentedHandle } from '@sekel/observability';
import { getSyncStatus, nudgeSync, retryFailedSync, syncNow } from '../main/sync/service';

/**
 * Cloud sync status, "Sync now", "Retry" for parked rows and a nudge when
 * the network comes back (sidebar indicator + Backup tab).
 * Events: sync:status, sync:applied.
 */
export function setupSyncHandlers(): void {
    instrumentedHandle('sync:getStatus', () => getSyncStatus());
    instrumentedHandle('sync:syncNow', () => syncNow());
    instrumentedHandle('sync:retryFailed', () => retryFailedSync());
    instrumentedHandle('sync:nudge', () => { nudgeSync(); });
}
