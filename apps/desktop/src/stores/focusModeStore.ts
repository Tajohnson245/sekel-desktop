import { create } from 'zustand';

/**
 * Focus mode (SEKEL-167): a study session full screen, with the sidebar,
 * banners and session chrome hidden and SEKEL notifications muted. Transient —
 * it lives only as long as the session that turned it on (the study player
 * turns it off when it unmounts), so nothing is persisted.
 */
interface FocusModeState {
    active: boolean;
    setActive: (active: boolean) => void;
    toggle: () => void;
}

export const useFocusModeStore = create<FocusModeState>((set, get) => ({
    active: false,
    setActive: (active) => {
        if (get().active === active) return;
        set({ active });
        // The window follows; a missing bridge (tests, renderer-only dev) just
        // leaves the in-app part of focus mode.
        void window.electronAPI?.window?.setFocusMode?.(active)?.catch(() => { /* best effort */ });
    },
    toggle: () => get().setActive(!get().active),
}));

// The window left full screen some other way (OS shortcut): focus mode is over.
if (typeof window !== 'undefined' && typeof window.electronAPI?.window?.onFocusModeEnded === 'function') {
    window.electronAPI.window.onFocusModeEnded(() => useFocusModeStore.setState({ active: false }));
}
