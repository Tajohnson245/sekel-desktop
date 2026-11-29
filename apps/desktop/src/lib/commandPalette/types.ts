import type { ComponentType } from 'react';

export type CommandGroup =
    | 'navigation'
    | 'study'
    | 'decks'
    | 'create'
    | 'toggles'
    | 'help'
    | 'cards';

export interface PaletteIconProps {
    size?: number;
    className?: string;
    'aria-hidden'?: boolean;
}

export interface PaletteCommand {
    /** Stable id (persisted in the recent list). */
    id: string;
    group: CommandGroup;
    /** Localized label shown in the row. */
    label: string;
    /** Extra search terms, always including English words so search works in any locale. */
    aliases?: string[];
    /** Secondary text on the right of the label (e.g. "12 due"). */
    hint?: string;
    icon?: ComponentType<PaletteIconProps>;
    /** Shortcut tokens for the chip, already formatted for this platform. */
    shortcut?: string[];
    /** Relevant to the current screen: boosted in ranking and listed first in Suggested. */
    contextual?: boolean;
    /** Order in the empty-state "Suggested" list (lower first); undefined = not suggested. */
    suggest?: number;
    /** Small tie-break added to the match score (keep well below tier gaps). */
    weight?: number;
    run: () => void;
}
