// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) => {
            if (!o) return k;
            const vals = Object.entries(o).filter(([n]) => n !== 'defaultValue').map(([n, v]) => `${n}=${String(v)}`);
            return vals.length ? `${k}[${vals.join(';')}]` : k;
        },
    }),
}));

import CommandPalette from '../components/CommandPalette/CommandPalette';
import ShortcutSheet from '../components/CommandPalette/ShortcutSheet';
import { useGlobalKeyboard } from '../hooks/useGlobalKeyboard';
import { usePaletteStore } from '../stores/paletteStore';
import type { PaletteCommand } from '../lib/commandPalette/types';

// SEKEL-164: palette open/close, keyboard navigation, and not hijacking
// Ctrl+K inside the Quill rich-text editor.

const ran: string[] = [];
const cmd = (id: string, label: string, extra: Partial<PaletteCommand> = {}): PaletteCommand =>
    ({ id, group: 'navigation', label, run: () => ran.push(id), suggest: 0, ...extra });

const COMMANDS: PaletteCommand[] = [
    cmd('nav.statistics', 'Go to Statistics', { aliases: ['statistics'], suggest: 2 }),
    cmd('nav.decks', 'Go to Decks', { aliases: ['decks'], suggest: 1 }),
    cmd('help.shortcuts', 'Keyboard shortcuts', { shortcut: ['?'], suggest: 3 }),
];

/** Minimal shell: the global keyboard hook + the palette driven by the store. */
function Shell({ withQuill = false }: { withQuill?: boolean }) {
    useGlobalKeyboard();
    const open = usePaletteStore((s) => s.paletteOpen);
    const sheet = usePaletteStore((s) => s.sheetOpen);
    const close = usePaletteStore((s) => s.closePalette);
    return (
        <div>
            <button data-testid="outside">outside</button>
            {withQuill && (
                <div className="ql-container">
                    <div className="ql-editor" contentEditable suppressContentEditableWarning data-testid="quill">text</div>
                </div>
            )}
            <input data-testid="plain-input" />
            {open && (
                <CommandPalette
                    commands={COMMANDS}
                    recent={[]}
                    onClose={close}
                    onRun={(c) => { close(); c.run(); }}
                    mac={false}
                />
            )}
            {sheet && <ShortcutSheet onClose={() => usePaletteStore.getState().closeSheet()} mac={false} />}
        </div>
    );
}

const renderShell = (props: { withQuill?: boolean } = {}) =>
    render(<MemoryRouter><Shell {...props} /></MemoryRouter>);

const ctrlK = (target: Element | Window = window) => fireEvent.keyDown(target, { key: 'k', ctrlKey: true });

beforeEach(() => {
    ran.length = 0;
    Object.defineProperty(window, 'electronAPI', { value: { platform: 'win32' }, configurable: true, writable: true });
    usePaletteStore.setState({ paletteOpen: false, sheetOpen: false });
    Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => cleanup());

describe('CommandPalette', () => {
    it('Ctrl+K opens it with the input focused; Ctrl+K again closes it', () => {
        renderShell();
        expect(screen.queryByTestId('command-palette')).toBeNull();
        act(() => { ctrlK(screen.getByTestId('outside')); });
        const dialog = screen.getByTestId('command-palette');
        expect(dialog.getAttribute('role')).toBe('dialog');
        expect(document.activeElement).toBe(screen.getByTestId('command-palette-input'));
        act(() => { ctrlK(screen.getByTestId('command-palette-input')); });
        expect(screen.queryByTestId('command-palette')).toBeNull();
    });

    it('opens from a plain text field too, and Esc closes it', () => {
        renderShell();
        act(() => { ctrlK(screen.getByTestId('plain-input')); });
        const input = screen.getByTestId('command-palette-input');
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(screen.queryByTestId('command-palette')).toBeNull();
    });

    it('does not open on ⌘K on Windows (Ctrl is the chord there)', () => {
        renderShell();
        act(() => { fireEvent.keyDown(window, { key: 'k', metaKey: true }); });
        expect(screen.queryByTestId('command-palette')).toBeNull();
    });

    it('leaves Ctrl+K to the Quill editor (insert link)', () => {
        renderShell({ withQuill: true });
        const quill = screen.getByTestId('quill');
        const ev = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
        act(() => { quill.dispatchEvent(ev); });
        expect(screen.queryByTestId('command-palette')).toBeNull();
        expect(ev.defaultPrevented).toBe(false);
    });

    it('arrow keys move the active option (announced via aria-activedescendant) and Enter runs it', () => {
        renderShell();
        act(() => { ctrlK(); });
        const input = screen.getByTestId('command-palette-input');
        const options = screen.getAllByRole('option');
        // Empty query: Suggested, in suggestion order.
        expect(options.map((o) => o.getAttribute('data-command-id'))).toEqual(['nav.decks', 'nav.statistics', 'help.shortcuts']);
        expect(input.getAttribute('aria-activedescendant')).toBe(options[0].id);
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(input.getAttribute('aria-activedescendant')).toBe(options[1].id);
        expect(options[1].getAttribute('aria-selected')).toBe('true');
        fireEvent.keyDown(input, { key: 'ArrowUp' });
        fireEvent.keyDown(input, { key: 'ArrowUp' }); // wraps to the last row
        expect(input.getAttribute('aria-activedescendant')).toBe(options[2].id);
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(ran).toEqual(['help.shortcuts']);
        expect(screen.queryByTestId('command-palette')).toBeNull();
    });

    it('typing filters and ranks; the count is announced; Enter runs the top hit', () => {
        renderShell();
        act(() => { ctrlK(); });
        const input = screen.getByTestId('command-palette-input');
        fireEvent.change(input, { target: { value: 'stat' } });
        const options = screen.getAllByRole('option');
        expect(options[0].getAttribute('data-command-id')).toBe('nav.statistics');
        expect(screen.getByTestId('command-palette-count').textContent).toBe(`palette.result_count[count=${options.length}]`);
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(ran).toEqual(['nav.statistics']);
    });

    it('shows the shortcut chip on rows and an empty message when nothing matches', () => {
        renderShell();
        act(() => { ctrlK(); });
        const row = screen.getAllByRole('option').find((o) => o.getAttribute('data-command-id') === 'help.shortcuts')!;
        expect(row.querySelector('.cmdk__item-shortcut')?.textContent).toBe('?');
        fireEvent.change(screen.getByTestId('command-palette-input'), { target: { value: 'zzzzqq' } });
        expect(screen.queryAllByRole('option')).toHaveLength(0);
        expect(screen.getByTestId('command-palette-empty')).toBeTruthy();
    });

    it('keys typed in the palette never reach screen key maps; Tab stays in the input', () => {
        const screenKeys = vi.fn();
        document.addEventListener('keydown', screenKeys);
        renderShell();
        act(() => { ctrlK(); });
        const input = screen.getByTestId('command-palette-input');
        fireEvent.keyDown(input, { key: '3' });
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(screenKeys).not.toHaveBeenCalled();
        document.removeEventListener('keydown', screenKeys);
        act(() => { ctrlK(); });
        const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        act(() => { screen.getByTestId('command-palette-input').dispatchEvent(tab); });
        expect(tab.defaultPrevented).toBe(true);
    });

    it('shows card search results in their own section', async () => {
        vi.useFakeTimers();
        const searchCards = vi.fn(async () => [cmd('card.n1', 'What does digoxin inhibit?', { group: 'cards', hint: 'Cardiology' })]);
        render(<CommandPalette commands={COMMANDS} recent={[]} onClose={vi.fn()} onRun={(c) => c.run()} searchCards={searchCards} />);
        fireEvent.change(screen.getByTestId('command-palette-input'), { target: { value: 'digoxin' } });
        await act(async () => { vi.advanceTimersByTime(200); });
        vi.useRealTimers();
        expect(searchCards).toHaveBeenCalledWith('digoxin');
        const opt = screen.getAllByRole('option').find((o) => o.getAttribute('data-command-id') === 'card.n1')!;
        expect(opt.textContent).toContain('Cardiology');
        fireEvent.click(opt);
        expect(ran).toEqual(['card.n1']);
    });
});

describe('Shortcut cheat sheet', () => {
    it('? opens it when not typing; Esc closes it', () => {
        renderShell();
        act(() => { fireEvent.keyDown(screen.getByTestId('outside'), { key: '?', shiftKey: true }); });
        const sheet = screen.getByTestId('shortcut-sheet');
        expect(sheet.textContent).toContain('shortcuts.open_palette');
        expect(sheet.textContent).toContain('shortcuts.rate_good');
        expect(sheet.textContent).toContain('Ctrl');
        fireEvent.keyDown(screen.getByTestId('shortcut-sheet-close'), { key: 'Escape' });
        expect(screen.queryByTestId('shortcut-sheet')).toBeNull();
    });

    it('? while typing in a field types a question mark instead', () => {
        renderShell();
        act(() => { fireEvent.keyDown(screen.getByTestId('plain-input'), { key: '?', shiftKey: true }); });
        expect(screen.queryByTestId('shortcut-sheet')).toBeNull();
    });
});
