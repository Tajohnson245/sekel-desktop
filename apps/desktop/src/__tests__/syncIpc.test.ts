import { describe, it, expect, vi, beforeEach } from 'vitest';

// SEKEL-169: the sync IPC surface — "Retry" for parked rows and the nudge
// the renderer sends when the network comes back.

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
vi.mock('@sekel/observability', () => ({
    instrumentedHandle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => { handlers.set(channel, fn); },
}));
const service = vi.hoisted(() => ({
    getSyncStatus: vi.fn(() => ({ state: 'idle' })),
    syncNow: vi.fn(async () => ({ state: 'idle', failed: 0 })),
    retryFailedSync: vi.fn(async () => ({ state: 'idle', failed: 0 })),
    nudgeSync: vi.fn(),
}));
vi.mock('../main/sync/service', () => service);

import { setupSyncHandlers } from '../ipc/sync';

beforeEach(() => {
    handlers.clear();
    for (const fn of Object.values(service)) fn.mockClear();
    setupSyncHandlers();
});

describe('sync IPC', () => {
    it('registers status, sync now, retry and nudge', () => {
        expect([...handlers.keys()].sort()).toEqual(['sync:getStatus', 'sync:nudge', 'sync:retryFailed', 'sync:syncNow']);
    });

    it('sync:retryFailed retries parked rows and returns the new status', async () => {
        const result = await handlers.get('sync:retryFailed')!({});
        expect(service.retryFailedSync).toHaveBeenCalledTimes(1);
        expect(service.syncNow).not.toHaveBeenCalled();
        expect(result).toEqual({ state: 'idle', failed: 0 });
    });

    it('sync:nudge only nudges (no forced cycle)', async () => {
        await handlers.get('sync:nudge')!({});
        expect(service.nudgeSync).toHaveBeenCalledTimes(1);
        expect(service.syncNow).not.toHaveBeenCalled();
    });
});
