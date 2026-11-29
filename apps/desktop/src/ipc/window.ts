import { BrowserWindow } from 'electron';
import { instrumentedHandle } from '@sekel/observability';
import { setNotificationsMuted } from './notifications';

/**
 * Focus mode (SEKEL-167): the study screen goes full screen while the
 * renderer hides the sidebar and the session chrome; SEKEL's own OS
 * notifications are held back meanwhile (study reminders already pause for
 * any open session — SEKEL-160 — this also covers streak / threshold ones).
 */

/** The BrowserWindow surface focus mode touches (a fake in tests). */
export interface FocusWindow {
    isFullScreen(): boolean;
    setFullScreen(flag: boolean): void;
    isSimpleFullScreen(): boolean;
    setSimpleFullScreen(flag: boolean): void;
    getBounds(): { x: number; y: number; width: number; height: number };
}

export interface FocusModeResult {
    active: boolean;
    fullScreen: boolean;
    bounds: { x: number; y: number; width: number; height: number };
}

/** Per window: was it already full screen before focus mode? Then leaving focus mode keeps it so. */
const wasFullScreen = new WeakMap<FocusWindow, boolean>();
const inFocus = new WeakSet<FocusWindow>();

/**
 * macOS uses simple (pre-Lion) full screen: instant, stays on the current
 * Space, no animation — closer to "hide everything else" than a new Space.
 * Windows / Linux use regular full screen.
 */
export function applyFocusMode(win: FocusWindow, active: boolean, platform: NodeJS.Platform): FocusModeResult {
    const mac = platform === 'darwin';
    const isFull = () => (mac ? win.isSimpleFullScreen() || win.isFullScreen() : win.isFullScreen());
    const setFull = (flag: boolean) => (mac ? win.setSimpleFullScreen(flag) : win.setFullScreen(flag));

    if (active && !inFocus.has(win)) {
        inFocus.add(win);
        const already = isFull();
        wasFullScreen.set(win, already);
        if (!already) setFull(true);
    } else if (!active && inFocus.has(win)) {
        inFocus.delete(win);
        if (!wasFullScreen.get(win)) setFull(false);
        wasFullScreen.delete(win);
    }
    return { active, fullScreen: isFull(), bounds: win.getBounds() };
}

export function isInFocusMode(win: FocusWindow): boolean {
    return inFocus.has(win);
}

const leaveListeners = new WeakMap<BrowserWindow, () => void>();

export function setupWindowHandlers(): void {
    instrumentedHandle('window:setFocusMode', (event, active: boolean) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win || win.isDestroyed()) return null;
        const on = active === true;
        if (on && !isInFocusMode(win)) {
            // Leaving full screen some other way (OS shortcut, menu) ends focus mode too.
            const onLeave = () => {
                leaveListeners.delete(win);
                if (!isInFocusMode(win)) return;
                applyFocusMode(win, false, process.platform);
                setNotificationsMuted(false);
                if (!win.isDestroyed()) win.webContents.send('window:focusModeEnded');
            };
            leaveListeners.set(win, onLeave);
            win.once('leave-full-screen', onLeave);
        } else if (!on) {
            const listener = leaveListeners.get(win);
            if (listener) {
                win.removeListener('leave-full-screen', listener);
                leaveListeners.delete(win);
            }
        }
        const result = applyFocusMode(win, on, process.platform);
        setNotificationsMuted(on);
        return result;
    });
}
