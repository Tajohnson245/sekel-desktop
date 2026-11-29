import { useEffect, useRef } from 'react';

/**
 * Screen-owned actions the palette asks for (SEKEL-164): "new card" lives in
 * DeckDetail's note editor, "import" in DeckList's import flow, a card-text
 * hit filters CardList's search. The palette
 * navigates first, so the screen may not be mounted yet: a request is kept
 * pending until a screen consumes it (on mount, or immediately via an event
 * when it is already mounted).
 */
export type CommandIntent =
    | { type: 'new-card'; deckId: string }
    | { type: 'import' }
    /** Open the study plan editor in Settings → Study (SEKEL-166). */
    | { type: 'edit-study-plan' }
    /** Card-text hit: open the deck with its card list filtered to the query. */
    | { type: 'filter-cards'; deckId: string; query: string };

const EVENT = 'sekel:command-intent';
let pending: CommandIntent | null = null;

export function requestIntent(intent: CommandIntent): void {
    pending = intent;
    window.dispatchEvent(new CustomEvent(EVENT));
}

function take(match: (i: CommandIntent) => boolean): CommandIntent | null {
    if (pending && match(pending)) {
        const i = pending;
        pending = null;
        return i;
    }
    return null;
}

/** Run `handler` for intents `match` accepts, whether requested before or after mount. */
export function useCommandIntent(match: (i: CommandIntent) => boolean, handler: (i: CommandIntent) => void, enabled = true): void {
    const matchRef = useRef(match);
    const handlerRef = useRef(handler);
    matchRef.current = match;
    handlerRef.current = handler;
    useEffect(() => {
        if (!enabled) return;
        const check = () => {
            const i = take(matchRef.current);
            if (i) handlerRef.current(i);
        };
        check();
        window.addEventListener(EVENT, check);
        return () => window.removeEventListener(EVENT, check);
    }, [enabled]);
}

/** Test hook. */
export function _resetIntents(): void {
    pending = null;
}
