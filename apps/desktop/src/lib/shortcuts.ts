/**
 * The one shortcut registry (SEKEL-164). The cheat sheet (`?`), the command
 * palette's shortcut chips and the study footer read their keys from here, so
 * a binding is described once. The listeners themselves stay in their
 * screens (useGlobalKeyboard, StudyPlayer, DeckList); keep them in step.
 *
 * Key tokens: 'Mod' is Ctrl on Windows/Linux and ⌘ on macOS; everything
 * else is shown as written.
 */

export type ShortcutGroup = 'global' | 'palette' | 'decks' | 'study';

export interface ShortcutDef {
    id: string;
    group: ShortcutGroup;
    keys: string[];
    /** i18n key under `shortcuts.` for the description. */
    labelKey: string;
}

export const SHORTCUTS: readonly ShortcutDef[] = [
    { id: 'palette', group: 'global', keys: ['Mod', 'K'], labelKey: 'open_palette' },
    { id: 'cheatSheet', group: 'global', keys: ['?'], labelKey: 'cheat_sheet' },
    { id: 'settings', group: 'global', keys: ['Mod', ','], labelKey: 'settings' },

    { id: 'paletteMove', group: 'palette', keys: ['↑', '↓'], labelKey: 'palette_move' },
    { id: 'paletteRun', group: 'palette', keys: ['Enter'], labelKey: 'palette_run' },
    { id: 'paletteClose', group: 'palette', keys: ['Esc'], labelKey: 'palette_close' },

    { id: 'newDeck', group: 'decks', keys: ['N'], labelKey: 'new_deck' },
    { id: 'searchDecks', group: 'decks', keys: ['/'], labelKey: 'search_decks' },

    { id: 'reveal', group: 'study', keys: ['Space'], labelKey: 'reveal' },
    // Pre-reveal confidence (SEKEL-168), only when turned on in Settings → Study.
    { id: 'confidenceUnsure', group: 'study', keys: ['Q'], labelKey: 'confidence_unsure' },
    { id: 'confidenceSure', group: 'study', keys: ['W'], labelKey: 'confidence_sure' },
    { id: 'rateAgain', group: 'study', keys: ['1'], labelKey: 'rate_again' },
    { id: 'rateHard', group: 'study', keys: ['2'], labelKey: 'rate_hard' },
    { id: 'rateGood', group: 'study', keys: ['3'], labelKey: 'rate_good' },
    { id: 'rateEasy', group: 'study', keys: ['4'], labelKey: 'rate_easy' },
    { id: 'undo', group: 'study', keys: ['U'], labelKey: 'undo' },
    { id: 'edit', group: 'study', keys: ['E'], labelKey: 'edit' },
    { id: 'suspend', group: 'study', keys: ['S'], labelKey: 'suspend' },
    { id: 'bury', group: 'study', keys: ['B'], labelKey: 'bury' },
    { id: 'flag', group: 'study', keys: ['F'], labelKey: 'flag' },
    { id: 'source', group: 'study', keys: ['O'], labelKey: 'source' },
    // "Why?" after a miss (SEKEL-171): only while a missed card is held on screen.
    { id: 'explain', group: 'study', keys: ['Y'], labelKey: 'explain' },
    { id: 'focusMode', group: 'study', keys: ['Z'], labelKey: 'focus_mode' },
    { id: 'exit', group: 'study', keys: ['Esc'], labelKey: 'exit' },
];

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ['global', 'palette', 'decks', 'study'];

export function isMacPlatform(): boolean {
    try {
        const p = typeof window !== 'undefined' ? window.electronAPI?.platform : undefined;
        if (p) return p === 'darwin';
        return typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
    } catch {
        return false;
    }
}

/** Display tokens for a key list on this platform ('Mod' → 'Ctrl' / '⌘'). */
export function formatKeys(keys: readonly string[], mac: boolean = isMacPlatform()): string[] {
    return keys.map((k) => (k === 'Mod' ? (mac ? '⌘' : 'Ctrl') : k));
}

export function shortcutKeys(id: string, mac?: boolean): string[] | undefined {
    const def = SHORTCUTS.find((s) => s.id === id);
    return def ? formatKeys(def.keys, mac) : undefined;
}

/** True when the platform's palette modifier is held (⌘ on macOS, Ctrl elsewhere). */
export function isPaletteChord(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, mac: boolean = isMacPlatform()): boolean {
    const mod = mac ? e.metaKey : e.ctrlKey;
    return mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
}

/**
 * Is the event aimed at a text field or a rich-text editor? Rich-text editors
 * (Quill: Ctrl/⌘K inserts a link) keep their own chords.
 */
export function isRichTextTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof el.closest !== 'function') return false;
    return el.isContentEditable || !!el.closest('.ql-container, [contenteditable="true"]');
}

export function isTypingTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || isRichTextTarget(el);
}

/**
 * Whether `el` is inside a subtree hidden with an inline `display: none` —
 * e.g. the always-mounted Generate page (AppLayout keeps it in the DOM so a
 * run survives navigation). Screens with document-level key handlers use it
 * so they don't act on keys while another page is showing (SEKEL-172).
 */
export function isHiddenSubtree(el: Element | null): boolean {
    for (let n: Element | null = el; n; n = n.parentElement) {
        if ((n as HTMLElement).style?.display === 'none') return true;
    }
    return false;
}
