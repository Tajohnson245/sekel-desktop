import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, CornerDownLeft } from 'lucide-react';
import type { PaletteCommand, CommandGroup } from '../../lib/commandPalette/types';
import { emptyStateSections, rankCommands } from '../../lib/commandPalette/rank';
import { formatKeys } from '../../lib/shortcuts';
import './CommandPalette.css';

export interface CommandPaletteProps {
    commands: readonly PaletteCommand[];
    /** Most-recent-first command ids. */
    recent: readonly string[];
    onClose: () => void;
    /** Called after the palette closes, with the chosen command (the caller runs it). */
    onRun: (command: PaletteCommand) => void;
    /** Card-text search; omitted = no card results (e.g. inside a study session). */
    searchCards?: (query: string) => Promise<PaletteCommand[]>;
    /** Shown above the input when only some commands are offered (study session). */
    notice?: string;
    mac?: boolean;
}

interface Section {
    id: string;
    title: string;
    items: PaletteCommand[];
}

const CARD_SEARCH_DEBOUNCE_MS = 150;
const CARD_SEARCH_MIN = 2;

/**
 * Command palette (SEKEL-164). One input, one ranked list. Follows the
 * Superhuman guidance: every command is reachable from one chord, fuzzy
 * matching with aliases, rows carry their shortcut so the palette teaches it,
 * and the list is sized so the last row is cut off to signal scroll.
 *
 * Accessibility: role="dialog" (modal) holding a combobox input that owns a
 * listbox; the active row is announced through aria-activedescendant and the
 * result count through a polite live region. Focus stays in the input (Tab
 * is trapped) and returns to where it was on close (handled by the host).
 */
export default function CommandPalette({ commands, recent, onClose, onRun, searchCards, notice, mac }: CommandPaletteProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);
    const [cardHits, setCardHits] = useState<{ query: string; items: PaletteCommand[] }>({ query: '', items: [] });
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const baseId = useId();
    const listId = `${baseId}-list`;

    useEffect(() => { inputRef.current?.focus(); }, []);

    // Debounced card-text search.
    const trimmed = query.trim();
    useEffect(() => {
        if (!searchCards || trimmed.length < CARD_SEARCH_MIN) return;
        let alive = true;
        const timer = setTimeout(() => {
            searchCards(trimmed)
                .then((items) => { if (alive) setCardHits({ query: trimmed, items }); })
                .catch(() => { if (alive) setCardHits({ query: trimmed, items: [] }); });
        }, CARD_SEARCH_DEBOUNCE_MS);
        return () => { alive = false; clearTimeout(timer); };
    }, [trimmed, searchCards]);

    const sections: Section[] = useMemo(() => {
        if (!trimmed) {
            const { recent: r, suggested } = emptyStateSections(commands, recent);
            return [
                { id: 'recent', title: t('palette.section_recent'), items: r },
                { id: 'suggested', title: t('palette.section_suggested'), items: suggested },
            ].filter((s) => s.items.length > 0);
        }
        const ranked = rankCommands(commands, trimmed, { recent, limit: 40 }).map((r) => r.command);
        const cards = searchCards && trimmed.length >= CARD_SEARCH_MIN && cardHits.query === trimmed ? cardHits.items : [];
        return [
            { id: 'results', title: t('palette.section_commands'), items: ranked },
            { id: 'cards', title: t('palette.section_cards'), items: cards },
        ].filter((s) => s.items.length > 0);
    }, [trimmed, commands, recent, t, searchCards, cardHits]);

    const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
    const activeIndex = flat.length === 0 ? -1 : Math.min(active, flat.length - 1);
    const optionId = (i: number) => `${baseId}-opt-${i}`;

    // Keep the active row in view.
    useEffect(() => {
        if (activeIndex < 0) return;
        const el = document.getElementById(`${baseId}-opt-${activeIndex}`);
        el?.scrollIntoView?.({ block: 'nearest' });
    }, [activeIndex, baseId]);

    const run = (cmd: PaletteCommand | undefined) => {
        if (!cmd) return;
        onRun(cmd);
    };

    const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        // Nothing typed here reaches a screen's own key map (study keys, Decks N //).
        e.stopPropagation();
        switch (e.key) {
            case 'ArrowDown':
                e.preventDefault();
                if (flat.length) setActive((activeIndex + 1) % flat.length);
                break;
            case 'ArrowUp':
                e.preventDefault();
                if (flat.length) setActive((activeIndex - 1 + flat.length) % flat.length);
                break;
            case 'Home':
                if (e.ctrlKey || e.metaKey) { e.preventDefault(); setActive(0); }
                break;
            case 'End':
                if (e.ctrlKey || e.metaKey) { e.preventDefault(); setActive(Math.max(0, flat.length - 1)); }
                break;
            case 'Enter':
                e.preventDefault();
                run(flat[activeIndex]);
                break;
            case 'Escape':
                e.preventDefault();
                onClose();
                break;
            case 'Tab':
                // Focus trap: the input is the palette's only tab stop.
                e.preventDefault();
                break;
        }
    };

    const groupLabel = (g: CommandGroup) => t(`palette.group.${g}`);
    let index = -1;

    return (
        <div className="cmdk-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-testid="command-palette-overlay">
            <div
                className="cmdk"
                role="dialog"
                aria-modal="true"
                aria-label={t('palette.title')}
                data-testid="command-palette"
                onKeyDown={onKeyDown}
            >
                {notice && <div className="cmdk__notice" data-testid="command-palette-notice">{notice}</div>}
                <div className="cmdk__input-row">
                    <Search size={18} className="cmdk__search-icon" aria-hidden />
                    <input
                        ref={inputRef}
                        className="cmdk__input"
                        role="combobox"
                        aria-expanded="true"
                        aria-controls={listId}
                        aria-autocomplete="list"
                        aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
                        aria-label={t('palette.title')}
                        placeholder={t('palette.placeholder')}
                        value={query}
                        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                        spellCheck={false}
                        autoComplete="off"
                        data-testid="command-palette-input"
                    />
                    <span className="kbd cmdk__esc">Esc</span>
                </div>

                <ul ref={listRef} id={listId} role="listbox" aria-label={t('palette.results')} className="cmdk__list" data-testid="command-palette-list">
                    {sections.map((section) => (
                        <li key={section.id} role="presentation" className="cmdk__section">
                            <div className="cmdk__section-title" aria-hidden>{section.title}</div>
                            <ul role="group" aria-label={section.title} className="cmdk__group">
                                {section.items.map((cmd) => {
                                    index += 1;
                                    const i = index;
                                    const selected = i === activeIndex;
                                    const Icon = cmd.icon;
                                    return (
                                        <li
                                            key={`${section.id}-${cmd.id}`}
                                            id={optionId(i)}
                                            role="option"
                                            aria-selected={selected}
                                            className={`cmdk__item ${selected ? 'is-active' : ''}`}
                                            data-command-id={cmd.id}
                                            data-testid="command-palette-item"
                                            onMouseMove={() => { if (!selected) setActive(i); }}
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={() => run(cmd)}
                                        >
                                            <span className="cmdk__item-icon" aria-hidden>
                                                {Icon ? <Icon size={16} /> : null}
                                            </span>
                                            <span className="cmdk__item-label">{cmd.label}</span>
                                            {cmd.hint && <span className="cmdk__item-hint">{cmd.hint}</span>}
                                            {trimmed && section.id === 'results' && (
                                                <span className="cmdk__item-group">{groupLabel(cmd.group)}</span>
                                            )}
                                            {cmd.shortcut && cmd.shortcut.length > 0 && (
                                                <span className="cmdk__item-shortcut" aria-label={t('palette.shortcut_aria', { keys: cmd.shortcut.join(' ') })}>
                                                    {cmd.shortcut.map((k) => <span key={k} className="kbd">{k}</span>)}
                                                </span>
                                            )}
                                            {selected && <CornerDownLeft size={14} className="cmdk__item-enter" aria-hidden />}
                                        </li>
                                    );
                                })}
                            </ul>
                        </li>
                    ))}
                </ul>

                {flat.length === 0 && (
                    <div className="cmdk__empty" data-testid="command-palette-empty">
                        {trimmed ? t('palette.no_results', { query: trimmed }) : t('palette.empty')}
                    </div>
                )}

                <div className="cmdk__footer" aria-hidden>
                    <span><span className="kbd">↑</span><span className="kbd">↓</span> {t('palette.footer_move')}</span>
                    <span><span className="kbd">↵</span> {t('palette.footer_run')}</span>
                    <span><span className="kbd">Esc</span> {t('palette.footer_close')}</span>
                    <span className="cmdk__footer-right">
                        {formatKeys(['?'], mac).map((k) => <span key={k} className="kbd">{k}</span>)} {t('palette.footer_shortcuts')}
                    </span>
                </div>

                <div className="sr-only" aria-live="polite" role="status" data-testid="command-palette-count">
                    {trimmed ? t('palette.result_count', { count: flat.length }) : ''}
                </div>
            </div>
        </div>
    );
}
