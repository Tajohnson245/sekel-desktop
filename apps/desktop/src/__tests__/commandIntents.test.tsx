// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { requestIntent, useCommandIntent, _resetIntents, type CommandIntent } from '../lib/commandPalette/intents';

// SEKEL-164: palette → screen hand-off survives the navigation in between.

function Listener({ deckId, onIntent }: { deckId: string; onIntent: (i: CommandIntent) => void }) {
    useCommandIntent((i) => i.type === 'new-card' && i.deckId === deckId, onIntent);
    return null;
}

afterEach(() => { cleanup(); _resetIntents(); });

describe('command intents', () => {
    it('delivers a request made before the screen mounted, once', () => {
        const onIntent = vi.fn();
        requestIntent({ type: 'new-card', deckId: 'd1' });
        const { unmount } = render(<Listener deckId="d1" onIntent={onIntent} />);
        expect(onIntent).toHaveBeenCalledWith({ type: 'new-card', deckId: 'd1' });
        unmount();
        render(<Listener deckId="d1" onIntent={onIntent} />);
        expect(onIntent).toHaveBeenCalledTimes(1);
    });

    it('delivers to an already-mounted screen, and ignores intents for other decks', () => {
        const onIntent = vi.fn();
        render(<Listener deckId="d1" onIntent={onIntent} />);
        act(() => { requestIntent({ type: 'new-card', deckId: 'd2' }); });
        expect(onIntent).not.toHaveBeenCalled();
        act(() => { requestIntent({ type: 'new-card', deckId: 'd1' }); });
        expect(onIntent).toHaveBeenCalledTimes(1);
    });
});
