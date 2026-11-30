import { create } from 'zustand';

/** Open state of the command palette and the shortcut cheat sheet (SEKEL-164). */
interface PaletteState {
    paletteOpen: boolean;
    sheetOpen: boolean;
    openPalette: () => void;
    closePalette: () => void;
    togglePalette: () => void;
    openSheet: () => void;
    closeSheet: () => void;
}

export const usePaletteStore = create<PaletteState>((set) => ({
    paletteOpen: false,
    sheetOpen: false,
    openPalette: () => set({ paletteOpen: true, sheetOpen: false }),
    closePalette: () => set({ paletteOpen: false }),
    togglePalette: () => set((s) => ({ paletteOpen: !s.paletteOpen, sheetOpen: false })),
    openSheet: () => set({ sheetOpen: true, paletteOpen: false }),
    closeSheet: () => set({ sheetOpen: false }),
}));
