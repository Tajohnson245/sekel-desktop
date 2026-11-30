import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePaletteStore } from '../stores/paletteStore';
import { isMacPlatform, isPaletteChord, isRichTextTarget, isTypingTarget } from '../lib/shortcuts';

/**
 * Global keyboard shortcuts (spec §8, SEKEL-164). Mounted once in the app
 * shell. Screen-scoped shortcuts (Study: Space/1-4/U/E/S/B/F/O/Z/Esc; Decks: N //)
 * live in their own listener inside each screen; this hook owns only the
 * app-wide bindings. Bindings are described in lib/shortcuts.ts.
 *
 *   ⌘K (macOS) / Ctrl+K → toggle the command palette, from anywhere, except
 *                          inside a rich-text editor (Quill: insert link)
 *   ?                    → keyboard shortcut cheat sheet (when not typing)
 *   ⌘, / Ctrl+,          → Settings
 *
 * Listens in the capture phase so a screen's own key map (e.g. the study
 * player's leech prompt, where K = keep) never sees the palette chord.
 */
export function useGlobalKeyboard() {
    const navigate = useNavigate();

    useEffect(() => {
        const mac = isMacPlatform();
        const onKey = (e: KeyboardEvent) => {
            if (isPaletteChord(e, mac)) {
                // Rich-text editors own Ctrl/⌘K (insert link) — let them have it.
                if (isRichTextTarget(e.target) || e.defaultPrevented) return;
                e.preventDefault();
                e.stopPropagation();
                usePaletteStore.getState().togglePalette();
                return;
            }
            if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                if (isTypingTarget(e.target)) return;
                const s = usePaletteStore.getState();
                if (s.paletteOpen) return;
                e.preventDefault();
                e.stopPropagation();
                if (s.sheetOpen) s.closeSheet();
                else s.openSheet();
                return;
            }
            const mod = mac ? e.metaKey : e.ctrlKey;
            if (mod && e.key === ',') {
                e.preventDefault();
                navigate('/profile');
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [navigate]);
}
