// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import type { SyncStatus } from '../types/electron';

// SEKEL-169: the sidebar sync indicator and its "needs attention" popover.

const navigate = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) => {
            if (!o) return k;
            const vals = Object.entries(o).map(([n, v]) => `${n}=${String(v)}`);
            return `${k}[${vals.join(';')}]`;
        },
    }),
}));

import { SyncIndicator } from '../components/Sync/SyncIndicator';

function status(patch: Partial<SyncStatus> = {}): SyncStatus {
    return {
        state: 'idle', pending: 0, failed: 0, failedError: null, retryParkedAt: null, failureStreak: 0,
        lastSyncAt: new Date(Date.now() - 2 * 60_000).toISOString(), lastError: null, phase: null, progress: 0,
        ...patch,
    };
}

let current: SyncStatus;
let listener: ((s: SyncStatus) => void) | null = null;
const sync = {
    getStatus: vi.fn(async () => current),
    onStatus: vi.fn((cb: (s: SyncStatus) => void) => { listener = cb; return () => { listener = null; }; }),
    syncNow: vi.fn(async () => current),
    retryFailed: vi.fn(async () => current),
    nudge: vi.fn(async () => undefined),
};

function setOnline(online: boolean) {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
}

async function renderWith(s: SyncStatus, variant: 'footer' | 'dot' = 'footer') {
    current = s;
    const r = render(<SyncIndicator variant={variant} />);
    await act(async () => { await Promise.resolve(); });
    return r;
}

beforeEach(() => {
    setOnline(true);
    (window as unknown as { electronAPI: unknown }).electronAPI = { sync };
    for (const fn of Object.values(sync)) fn.mockClear();
    navigate.mockClear();
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('SyncIndicator', () => {
    it('shows a quiet synced state with "Synced 2 min ago"', async () => {
        await renderWith(status());
        const root = screen.getByTestId('sync-indicator');
        expect(root.dataset.state).toBe('synced');
        expect(screen.getByTestId('sync-indicator-btn').getAttribute('aria-label')).toBe('sync_indicator.synced_minutes_ago[count=2]');
    });

    it('renders nothing while sync is off for the account', async () => {
        await renderWith(status({ state: 'disabled' }));
        expect(screen.queryByTestId('sync-indicator')).toBeNull();
    });

    it('opens a popover with Retry and a settings link when rows are parked', async () => {
        await renderWith(status({ failed: 3, failedError: 'value out of range for type integer' }));
        const btn = screen.getByTestId('sync-indicator-btn');
        expect(screen.getByTestId('sync-indicator').dataset.state).toBe('attention');
        expect(btn.getAttribute('aria-label')).toBe('sync_indicator.attention[count=3]');
        expect(btn.getAttribute('aria-expanded')).toBe('false');

        fireEvent.click(btn);
        const pop = screen.getByTestId('sync-popover');
        expect(pop.getAttribute('role')).toBe('dialog');
        expect(btn.getAttribute('aria-expanded')).toBe('true');
        expect(pop.textContent).toContain('sync_indicator.attention_detail');
        expect(pop.textContent).toContain('sync_indicator.safe_locally');

        await act(async () => { fireEvent.click(screen.getByTestId('sync-retry-btn')); });
        expect(sync.retryFailed).toHaveBeenCalledTimes(1);
        expect(sync.syncNow).not.toHaveBeenCalled();

        fireEvent.click(screen.getByTestId('sync-settings-link'));
        expect(navigate).toHaveBeenCalledWith('/profile#backup');
        expect(screen.queryByTestId('sync-popover')).toBeNull();
    });

    it('explains a server that needs an update instead of alarming', async () => {
        await renderWith(status({ failed: 1, failedError: 'column "triage_state" of relation "cards" does not exist' }));
        expect(screen.getByTestId('sync-indicator-btn').getAttribute('aria-label')).toBe('sync_indicator.attention_server[count=1]');
        fireEvent.click(screen.getByTestId('sync-indicator-btn'));
        expect(screen.getByTestId('sync-popover').textContent).toContain('sync_indicator.attention_server_detail');
    });

    it('closes the popover on Escape and returns focus to the button', async () => {
        await renderWith(status({ failed: 1 }));
        const btn = screen.getByTestId('sync-indicator-btn');
        fireEvent.click(btn);
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByTestId('sync-popover')).toBeNull();
        expect(document.activeElement).toBe(btn);
    });

    it('offers "Sync now" (not Retry) when nothing is parked', async () => {
        await renderWith(status());
        fireEvent.click(screen.getByTestId('sync-indicator-btn'));
        await act(async () => { fireEvent.click(screen.getByTestId('sync-now-btn')); });
        expect(sync.syncNow).toHaveBeenCalledTimes(1);
        expect(sync.retryFailed).not.toHaveBeenCalled();
    });

    it('goes offline on the offline event and nudges sync when back online', async () => {
        await renderWith(status());
        setOnline(false);
        act(() => { window.dispatchEvent(new Event('offline')); });
        expect(screen.getByTestId('sync-indicator').dataset.state).toBe('offline');
        expect(screen.getByTestId('sync-indicator-btn').getAttribute('aria-label')).toBe('sync_indicator.offline');

        setOnline(true);
        act(() => { window.dispatchEvent(new Event('online')); });
        expect(screen.getByTestId('sync-indicator').dataset.state).toBe('synced');
        expect(sync.nudge).toHaveBeenCalledTimes(1);
    });

    it('shows syncing only after a second, and the collapsed variant is just the dot', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: false });
        await renderWith(status(), 'dot');
        act(() => { listener?.(status({ state: 'syncing', phase: 'uploading' })); });
        expect(screen.getByTestId('sync-indicator').dataset.state).toBe('synced');
        act(() => { vi.advanceTimersByTime(1100); });
        expect(screen.getByTestId('sync-indicator').dataset.state).toBe('syncing');
        expect(screen.getByTestId('sync-indicator').className).toContain('sync-indicator--dot');
        expect(screen.getByTestId('sync-indicator-btn').querySelector('svg')).toBeNull();
    });

    it('announces only settled states, without chatter', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: false });
        await renderWith(status());
        const live = screen.getByTestId('sync-indicator-live');
        expect(live.getAttribute('role')).toBe('status');
        expect(live.getAttribute('aria-live')).toBe('polite');
        act(() => { vi.advanceTimersByTime(1600); });
        expect(live.textContent).toBe('sync_indicator.announce_synced');

        // A blip to attention and straight back is never announced.
        act(() => { listener?.(status({ failed: 1 })); });
        act(() => { vi.advanceTimersByTime(500); });
        act(() => { listener?.(status()); });
        act(() => { vi.advanceTimersByTime(1600); });
        expect(live.textContent).toBe('sync_indicator.announce_synced');

        // A state that sticks is announced once it settles.
        act(() => { listener?.(status({ failed: 2 })); });
        act(() => { vi.advanceTimersByTime(1000); });
        expect(live.textContent).toBe('sync_indicator.announce_synced');
        act(() => { vi.advanceTimersByTime(600); });
        expect(live.textContent).toBe('sync_indicator.attention[count=2]');
    });
});
