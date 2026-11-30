import { describe, it, expect, vi, beforeEach } from 'vitest';

// SEKEL-167: the focus-mode IPC handler — full screen in, back out, the
// window's own full-screen state respected, and SEKEL notifications muted.

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
vi.mock('@sekel/observability', () => ({
    instrumentedHandle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => { handlers.set(channel, fn); },
}));

class FakeWindow {
    full = false;
    simple = false;
    destroyed = false;
    listeners = new Map<string, () => void>();
    sent: string[] = [];
    webContents = { send: (ch: string) => { this.sent.push(ch); } };
    isFullScreen() { return this.full; }
    setFullScreen(flag: boolean) {
        const was = this.full;
        this.full = flag;
        if (was && !flag) this.listeners.get('leave-full-screen')?.();
    }
    isSimpleFullScreen() { return this.simple; }
    setSimpleFullScreen(flag: boolean) { this.simple = flag; }
    getBounds() { return this.full || this.simple ? { x: 0, y: 0, width: 1920, height: 1080 } : { x: 100, y: 80, width: 1400, height: 900 }; }
    isDestroyed() { return this.destroyed; }
    once(ev: string, fn: () => void) { this.listeners.set(ev, () => { this.listeners.delete(ev); fn(); }); }
    removeListener(ev: string) { this.listeners.delete(ev); }
}
let currentWin: FakeWindow;
vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: () => currentWin } }));
const setNotificationsMuted = vi.fn();
vi.mock('../ipc/notifications', () => ({ setNotificationsMuted: (m: boolean) => setNotificationsMuted(m) }));

import { applyFocusMode, setupWindowHandlers } from '../ipc/window';

beforeEach(() => {
    handlers.clear();
    setNotificationsMuted.mockClear();
    currentWin = new FakeWindow();
    setupWindowHandlers();
});

const invoke = (active: boolean) => handlers.get('window:setFocusMode')!({ sender: {} }, active) as {
    active: boolean; fullScreen: boolean; bounds: { width: number; height: number };
};

describe('window:setFocusMode', () => {
    it('goes full screen and mutes notifications, then restores both', () => {
        const on = invoke(true);
        expect(on).toMatchObject({ active: true, fullScreen: true, bounds: { width: 1920, height: 1080 } });
        expect(setNotificationsMuted).toHaveBeenLastCalledWith(true);

        const off = invoke(false);
        expect(off).toMatchObject({ active: false, fullScreen: false, bounds: { width: 1400, height: 900 } });
        expect(setNotificationsMuted).toHaveBeenLastCalledWith(false);
        // Leaving on our own terms isn't reported back as "ended elsewhere".
        expect(currentWin.sent).toEqual([]);
    });

    it('leaves a window that was already full screen as it was', () => {
        currentWin.full = true;
        invoke(true);
        invoke(false);
        expect(currentWin.full).toBe(true);
    });

    it('is idempotent', () => {
        invoke(true);
        invoke(true);
        expect(currentWin.full).toBe(true);
        invoke(false);
        invoke(false);
        expect(currentWin.full).toBe(false);
    });

    it('ends focus mode when the window leaves full screen some other way', () => {
        invoke(true);
        currentWin.setFullScreen(false); // e.g. an OS shortcut
        expect(currentWin.sent).toEqual(['window:focusModeEnded']);
        expect(setNotificationsMuted).toHaveBeenLastCalledWith(false);
    });

    it('returns null without a live window', () => {
        currentWin.destroyed = true;
        expect(invoke(true)).toBeNull();
    });
});

describe('applyFocusMode on macOS', () => {
    it('uses simple full screen (no new Space)', () => {
        const win = new FakeWindow();
        expect(applyFocusMode(win, true, 'darwin')).toMatchObject({ fullScreen: true });
        expect(win.simple).toBe(true);
        expect(win.full).toBe(false);
        applyFocusMode(win, false, 'darwin');
        expect(win.simple).toBe(false);
    });
});
