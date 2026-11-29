import { useEffect, useState } from 'react';
import { useSyncStatus } from './useSyncStatus';
import { deriveSyncIndicator, SYNCING_SHOW_AFTER_MS, type SyncIndicatorView } from '../lib/syncIndicator';

/** navigator.onLine, kept current; coming back online nudges the sync engine past its backoff. */
export function useOnline(): boolean {
    const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
    useEffect(() => {
        const up = () => {
            setOnline(true);
            void window.electronAPI?.sync?.nudge?.().catch(() => undefined);
        };
        const down = () => setOnline(false);
        window.addEventListener('online', up);
        window.addEventListener('offline', down);
        return () => {
            window.removeEventListener('online', up);
            window.removeEventListener('offline', down);
        };
    }, []);
    return online;
}

/** `value`, but only once it has stayed the same for `ms` (so a live region doesn't chatter). */
export function useSettledValue<T>(value: T, ms: number): T {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        const id = setTimeout(() => setSettled(value), ms);
        return () => clearTimeout(id);
    }, [value, ms]);
    return settled;
}

/** The sidebar sync indicator's state (lib/syncIndicator.ts) with live inputs. */
export function useSyncIndicator(): SyncIndicatorView & { now: number } {
    const status = useSyncStatus();
    const online = useOnline();
    const syncing = status?.state === 'syncing';
    const [syncingSince, setSyncingSince] = useState<number | null>(null);
    const [now, setNow] = useState(() => Date.now());

    // Track how long the current cycle has been running; re-render once it crosses the threshold.
    useEffect(() => {
        if (!syncing) {
            setSyncingSince(null);
            return;
        }
        const started = Date.now();
        setSyncingSince(started);
        const id = setTimeout(() => setNow(Date.now()), SYNCING_SHOW_AFTER_MS + 50);
        return () => clearTimeout(id);
    }, [syncing]);

    // Keep "Synced N min ago" fresh.
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(id);
    }, []);

    const current = Math.max(now, Date.now());
    const view = deriveSyncIndicator({
        status,
        online,
        syncingForMs: syncing && syncingSince !== null ? current - syncingSince : 0,
    });
    return { ...view, now: current };
}
