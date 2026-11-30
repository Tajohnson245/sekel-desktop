import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, X, Pencil, Scissors, FileText, Filter, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DraftCard } from '../../lib/types';
import {
    FLAG_ORDER, answerHighlightTerms, assessDrafts, sortFlaggedFirst, splitListIntoCloze,
    type DraftFlag, type SplitDraft,
} from '../../lib/draftQuality';
import { isHiddenSubtree, isTypingTarget } from '../../lib/shortcuts';
import { sanitize } from '../../lib/sanitize';
import { Button, Select } from '../UI';
import SourcePanel from '../Source/SourcePanel';
import './DraftReview.css';

export interface DraftReviewProps {
    /** Drafts to review, any order (shown oldest-first, flagged first). */
    drafts: DraftCard[];
    deckId: string;
    onDeckChange: (deckId: string) => void;
    deckOptions: { value: string; label: string }[];
    /** Offers "New deck…" in the deck picker. */
    onCreateDeck?: () => void;
    /** Front fields of the target deck's cards, for the duplicate check. */
    existingFronts: string[];
    onAccept: (ids: string[]) => Promise<void> | void;
    onReject: (ids: string[]) => Promise<void> | void;
    onEdit: (id: string, updates: { front: string; back: string }) => Promise<void> | void;
    onSplit: (id: string, parts: SplitDraft[]) => Promise<void> | void;
    /** Shown when the deck picker is empty and the user tries to accept. */
    onNeedDeck?: () => void;
    busy?: boolean;
    /** Extra toolbar content (e.g. "Generate more"). */
    toolbarExtra?: ReactNode;
}

const NEW_DECK = '__new__';

function draftHtml(html: string): string {
    // Show a cloze deletion as marked text so reviewers see what is hidden.
    return sanitize(html.replace(/\{\{c\d+::(.*?)(?:::[^}]*)?\}\}/g, '<mark class="draft-cloze">$1</mark>'));
}

/**
 * The curated drafts review (SEKEL-165). A list people actually get through:
 * checkboxes and batch Accept / Reject, a keyboard flow (J/K or ↑/↓ move,
 * A accept, X reject, E edit, Space select, O source, Shift+A accept all
 * shown), quality flags as chips with flagged drafts first, a "Flagged only"
 * filter, one-click "Split into cloze" for list answers, and the source
 * excerpt each card came from.
 */
export default function DraftReview({
    drafts, deckId, onDeckChange, deckOptions, onCreateDeck, existingFronts,
    onAccept, onReject, onEdit, onSplit, onNeedDeck, busy = false, toolbarExtra,
}: DraftReviewProps) {
    const { t } = useTranslation();
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [cursorId, setCursorId] = useState<string | null>(null);
    const [flaggedOnly, setFlaggedOnly] = useState(false);
    const [editing, setEditing] = useState<{ id: string; front: string; back: string } | null>(null);
    const [openSource, setOpenSource] = useState<string | null>(null);
    const rowRefs = useRef(new Map<string, HTMLLIElement>());
    const rootRef = useRef<HTMLDivElement>(null);

    const ordered = useMemo(
        () => [...drafts].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
        [drafts],
    );
    const flags = useMemo(() => assessDrafts(ordered, existingFronts), [ordered, existingFronts]);
    const flaggedCount = useMemo(() => ordered.filter((d) => (flags.get(d.id)?.length ?? 0) > 0).length, [ordered, flags]);
    const visible = useMemo(() => {
        const sorted = sortFlaggedFirst(ordered, flags);
        return flaggedOnly ? sorted.filter((d) => (flags.get(d.id)?.length ?? 0) > 0) : sorted;
    }, [ordered, flags, flaggedOnly]);

    // Keep the cursor on a visible draft; after the current one leaves, move to
    // the one that took its place.
    const lastIndexRef = useRef(0);
    const cursorIndex = Math.max(0, visible.findIndex((d) => d.id === cursorId));
    const current = visible.length > 0 ? visible[Math.min(cursorIndex, visible.length - 1)] : null;
    useEffect(() => {
        if (visible.length === 0) { setCursorId(null); return; }
        if (!cursorId || !visible.some((d) => d.id === cursorId)) {
            const i = Math.min(lastIndexRef.current, visible.length - 1);
            setCursorId(visible[i].id);
        }
    }, [visible, cursorId]);
    useEffect(() => {
        const i = visible.findIndex((d) => d.id === cursorId);
        if (i >= 0) lastIndexRef.current = i;
    }, [visible, cursorId]);

    // Drop selections of drafts that are gone.
    useEffect(() => {
        setSelected((prev) => {
            const ids = new Set(drafts.map((d) => d.id));
            const next = new Set([...prev].filter((id) => ids.has(id)));
            return next.size === prev.size ? prev : next;
        });
    }, [drafts]);

    useEffect(() => {
        if (!cursorId) return;
        const el = rowRefs.current.get(cursorId);
        if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    }, [cursorId]);

    const selectedVisible = visible.filter((d) => selected.has(d.id)).map((d) => d.id);

    const accept = useCallback(async (ids: string[]) => {
        if (ids.length === 0 || busy) return;
        if (!deckId) { onNeedDeck?.(); return; }
        await onAccept(ids);
    }, [busy, deckId, onAccept, onNeedDeck]);

    const reject = useCallback(async (ids: string[]) => {
        if (ids.length === 0 || busy) return;
        await onReject(ids);
    }, [busy, onReject]);

    const startEdit = useCallback((d: DraftCard) => {
        setEditing({ id: d.id, front: d.front, back: d.back });
        setCursorId(d.id);
    }, []);

    const saveEdit = useCallback(async () => {
        if (!editing) return;
        const { id, front, back } = editing;
        setEditing(null);
        const d = drafts.find((x) => x.id === id);
        if (d && (d.front !== front || d.back !== back) && front.trim() && back.trim()) {
            await onEdit(id, { front, back });
        }
    }, [editing, drafts, onEdit]);

    const toggleSelect = (id: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const allVisibleSelected = visible.length > 0 && selectedVisible.length === visible.length;
    const toggleSelectAll = () => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (allVisibleSelected) visible.forEach((d) => next.delete(d.id));
            else visible.forEach((d) => next.add(d.id));
            return next;
        });
    };

    // Keyboard flow. Inert while typing (inline edit, deck picker) and with
    // Ctrl / ⌘ / Alt held, so app chords keep working.
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (editing || isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
            if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
            // The Generate page stays mounted (hidden) on other pages: its review must not take their keys.
            if (isHiddenSubtree(rootRef.current)) return;
            const move = (delta: number) => {
                if (visible.length === 0) return;
                const i = Math.min(Math.max(cursorIndex + delta, 0), visible.length - 1);
                setCursorId(visible[i].id);
            };
            const k = e.key;
            if (k === 'j' || k === 'J' || k === 'ArrowDown') { e.preventDefault(); move(1); return; }
            if (k === 'k' || k === 'K' || k === 'ArrowUp') { e.preventDefault(); move(-1); return; }
            if (e.repeat) return;
            if (k === 'A' && e.shiftKey) { e.preventDefault(); void accept(visible.map((d) => d.id)); return; }
            if (!current) return;
            if (k === 'a' || k === 'A') { e.preventDefault(); void accept([current.id]); }
            else if (k === 'x' || k === 'X') { e.preventDefault(); void reject([current.id]); }
            else if (k === 'e' || k === 'E') { e.preventDefault(); startEdit(current); }
            else if (k === ' ') { e.preventDefault(); toggleSelect(current.id); }
            else if (k === 'o' || k === 'O') { e.preventDefault(); setOpenSource((s) => (s === current.id ? null : current.id)); }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [editing, visible, cursorIndex, current, accept, reject, startEdit]);

    const flagLabel = (f: DraftFlag) => {
        if (f.kind === 'duplicate') return t(f.against === 'deck' ? 'drafts.flags.duplicate_deck' : 'drafts.flags.duplicate_draft');
        return t(`drafts.flags.${f.kind}`);
    };

    const deckSelectOptions = useMemo(() => [
        ...(onCreateDeck ? [{ value: NEW_DECK, label: t('drafts.new_deck') }] : []),
        ...deckOptions,
    ], [deckOptions, onCreateDeck, t]);

    return (
        <div className="draft-review" data-testid="draft-review" ref={rootRef}>
            <div className="draft-review__toolbar">
                <label className="draft-review__check-all">
                    <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        aria-label={t('drafts.select_all')}
                        disabled={visible.length === 0}
                    />
                </label>
                <Select
                    containerClassName="draft-review__deck"
                    value={deckId}
                    onChange={(e) => {
                        if (e.target.value === NEW_DECK) onCreateDeck?.();
                        else onDeckChange(e.target.value);
                    }}
                    aria-label={t('drafts.target_deck')}
                    placeholder={t('drafts.select_deck')}
                    options={deckSelectOptions}
                />
                <span className="draft-review__count" data-testid="draft-review-count">
                    {selectedVisible.length > 0
                        ? t('drafts.selected_count', { count: selectedVisible.length })
                        : t('drafts.review_count', { count: visible.length })}
                </span>
                <div className="draft-review__actions">
                    <Button
                        variant={flaggedOnly ? 'primary' : 'ghost'}
                        size="sm"
                        onClick={() => setFlaggedOnly((v) => !v)}
                        icon={<Filter size={14} />}
                        aria-pressed={flaggedOnly}
                        data-testid="flagged-only"
                    >
                        {t('drafts.flagged_only', { count: flaggedCount })}
                    </Button>
                    {selectedVisible.length > 0 ? (
                        <>
                            <Button variant="secondary" size="sm" icon={<X size={14} />} disabled={busy} onClick={() => void reject(selectedVisible)}>
                                {t('drafts.reject_selected', { count: selectedVisible.length })}
                            </Button>
                            <Button variant="primary" size="sm" icon={<Check size={14} />} disabled={busy} onClick={() => void accept(selectedVisible)}>
                                {t('drafts.accept_selected', { count: selectedVisible.length })}
                            </Button>
                        </>
                    ) : (
                        <Button variant="primary" size="sm" icon={<Check size={14} />} disabled={busy || visible.length === 0} onClick={() => void accept(visible.map((d) => d.id))}>
                            {t('drafts.accept_all', { count: visible.length })}
                        </Button>
                    )}
                    {toolbarExtra}
                </div>
            </div>

            <p className="draft-review__keys" aria-hidden="true">
                <span><span className="kbd">J</span>/<span className="kbd">K</span> {t('drafts.keys.move')}</span>
                <span><span className="kbd">A</span> {t('drafts.keys.accept')}</span>
                <span><span className="kbd">X</span> {t('drafts.keys.reject')}</span>
                <span><span className="kbd">E</span> {t('drafts.keys.edit')}</span>
                <span><span className="kbd">Space</span> {t('drafts.keys.select')}</span>
                <span><span className="kbd">O</span> {t('drafts.keys.source')}</span>
                <span><span className="kbd">Shift</span>+<span className="kbd">A</span> {t('drafts.keys.accept_all')}</span>
            </p>

            {visible.length === 0 ? (
                <div className="draft-review__empty" data-testid="draft-review-empty">
                    {flaggedOnly ? t('drafts.no_flagged') : t('drafts.empty')}
                </div>
            ) : (
                <ul className="draft-review__list" role="listbox" aria-label={t('drafts.title')} aria-multiselectable="true">
                    {visible.map((d) => {
                        const dFlags = [...(flags.get(d.id) ?? [])].sort((a, b) => FLAG_ORDER.indexOf(a.kind) - FLAG_ORDER.indexOf(b.kind));
                        const isCurrent = current?.id === d.id;
                        const isEditing = editing?.id === d.id;
                        const canSplit = dFlags.some((f) => f.kind === 'list');
                        const showSource = openSource === d.id;
                        return (
                            <li
                                key={d.id}
                                ref={(el) => { if (el) rowRefs.current.set(d.id, el); else rowRefs.current.delete(d.id); }}
                                className={`draft-row${isCurrent ? ' is-current' : ''}${selected.has(d.id) ? ' is-selected' : ''}`}
                                role="option"
                                aria-selected={selected.has(d.id)}
                                aria-current={isCurrent ? 'true' : undefined}
                                data-testid="draft-row"
                                data-draft-id={d.id}
                                onClick={() => setCursorId(d.id)}
                            >
                                <input
                                    type="checkbox"
                                    className="draft-row__check"
                                    checked={selected.has(d.id)}
                                    onChange={() => toggleSelect(d.id)}
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label={t('drafts.select_one')}
                                />
                                <div className="draft-row__body">
                                    {isEditing ? (
                                        <div className="draft-row__edit">
                                            <label className="draft-row__label" htmlFor={`draft-front-${d.id}`}>{t('drafts.front')}</label>
                                            <textarea
                                                id={`draft-front-${d.id}`}
                                                className="draft-row__textarea"
                                                value={editing.front}
                                                autoFocus
                                                rows={2}
                                                onChange={(e) => setEditing({ ...editing, front: e.target.value })}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(null); }
                                                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void saveEdit(); }
                                                }}
                                            />
                                            <label className="draft-row__label" htmlFor={`draft-back-${d.id}`}>{t('drafts.back')}</label>
                                            <textarea
                                                id={`draft-back-${d.id}`}
                                                className="draft-row__textarea"
                                                value={editing.back}
                                                rows={3}
                                                onChange={(e) => setEditing({ ...editing, back: e.target.value })}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(null); }
                                                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void saveEdit(); }
                                                }}
                                            />
                                            <div className="draft-row__edit-actions">
                                                <span className="draft-row__hint">{t('drafts.edit_hint')}</span>
                                                <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
                                                <Button variant="primary" size="sm" onClick={() => void saveEdit()}>{t('common.save')}</Button>
                                            </div>
                                        </div>
                                    ) : (
                                        <>
                                            <div className="draft-row__qa">
                                                <div className="draft-row__front" dangerouslySetInnerHTML={{ __html: draftHtml(d.front) }} />
                                                <div className="draft-row__back" dangerouslySetInnerHTML={{ __html: draftHtml(d.back) }} />
                                            </div>
                                            <div className="draft-row__meta">
                                                {d.format && d.format !== 'basic' && (
                                                    <span className="chip chip-neutral draft-row__format">{t(`drafts.formats.${d.format}`)}</span>
                                                )}
                                                {dFlags.map((f) => (
                                                    <span
                                                        key={f.kind}
                                                        className={`chip ${f.kind === 'not_in_source' || f.kind === 'answer_leak' ? 'chip-rose' : 'chip-amber'}`}
                                                        data-testid={`flag-${f.kind}`}
                                                        title={t(`drafts.flags.${f.kind}_tip`)}
                                                    >
                                                        {flagLabel(f)}
                                                    </span>
                                                ))}
                                                {d.source_doc_name && (
                                                    <button
                                                        type="button"
                                                        className="draft-row__source-btn"
                                                        onClick={(e) => { e.stopPropagation(); setOpenSource(showSource ? null : d.id); }}
                                                        aria-expanded={showSource}
                                                        data-testid="draft-source-toggle"
                                                    >
                                                        <FileText size={12} /> {showSource ? t('source.hide') : t('source.show')}
                                                    </button>
                                                )}
                                            </div>
                                            {showSource && (
                                                <div className="draft-row__source">
                                                    <SourcePanel
                                                        variant="inline"
                                                        docName={d.source_doc_name}
                                                        sourceRef={d.source_ref}
                                                        excerpt={d.source_excerpt}
                                                        terms={answerHighlightTerms(d)}
                                                    />
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                                {!isEditing && (
                                    <div className="draft-row__actions" onClick={(e) => e.stopPropagation()}>
                                        {canSplit && (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                icon={<Scissors size={14} />}
                                                disabled={busy}
                                                onClick={() => void onSplit(d.id, splitListIntoCloze(d))}
                                                title={t('drafts.split_cloze_tip')}
                                                data-testid="split-cloze"
                                            >
                                                {t('drafts.split_cloze')}
                                            </Button>
                                        )}
                                        <Button variant="icon" size="sm" icon={<Pencil size={14} />} onClick={() => startEdit(d)} title={`${t('drafts.edit')} (E)`} aria-label={t('drafts.edit')} />
                                        <Button variant="icon" size="sm" className="text-danger" icon={<X size={14} />} disabled={busy} onClick={() => void reject([d.id])} title={`${t('drafts.reject')} (X)`} aria-label={t('drafts.reject')} />
                                        <Button variant="primary" size="sm" icon={<Plus size={14} />} disabled={busy} onClick={() => void accept([d.id])} title={`${t('drafts.accept')} (A)`}>
                                            {t('drafts.accept')}
                                        </Button>
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
