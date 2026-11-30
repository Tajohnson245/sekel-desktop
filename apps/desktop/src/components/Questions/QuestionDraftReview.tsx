import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, X, FileText, Filter, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Question } from '@sekel/db';
import { assessQuestions, SEVERE_QUESTION_FLAGS, type QuestionFlag } from '../../lib/questionQuality';
import { choiceLetter } from '../../lib/questionSession';
import { isHiddenSubtree, isTypingTarget } from '../../lib/shortcuts';
import { keyTerms } from '../../lib/textTerms';
import { Button, Select } from '../UI';
import SourcePanel from '../Source/SourcePanel';
import '../Drafts/DraftReview.css';

export interface QuestionDraftReviewProps {
    drafts: Question[];
    /** Stems already in the bank, for the duplicate check. */
    bankStems: string[];
    deckId: string;
    onDeckChange: (deckId: string) => void;
    deckOptions: { value: string; label: string }[];
    onCreateDeck?: () => void;
    onAccept: (ids: string[]) => Promise<void> | void;
    onReject: (ids: string[]) => Promise<void> | void;
    onNeedDeck?: () => void;
    busy?: boolean;
    toolbarExtra?: ReactNode;
}

const NEW_DECK = '__new__';

/**
 * The curated review for AI-written questions (SEKEL-172), the MCQ version of
 * the drafts review (SEKEL-165): checkboxes and batch Accept / Reject into a
 * deck's question bank, quality flags with flagged questions first and a
 * "Flagged only" filter, the source passage, and the same keyboard flow
 * (J/K move, A accept, X reject, Space select, O source, Shift+A accept all).
 */
export default function QuestionDraftReview({
    drafts, bankStems, deckId, onDeckChange, deckOptions, onCreateDeck, onAccept, onReject, onNeedDeck,
    busy = false, toolbarExtra,
}: QuestionDraftReviewProps) {
    const { t } = useTranslation();
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [cursorId, setCursorId] = useState<string | null>(null);
    const [flaggedOnly, setFlaggedOnly] = useState(false);
    const [openSource, setOpenSource] = useState<string | null>(null);
    const rowRefs = useRef(new Map<string, HTMLLIElement>());
    const rootRef = useRef<HTMLDivElement>(null);

    const ordered = useMemo(
        () => [...drafts].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
        [drafts],
    );
    const flags = useMemo(() => assessQuestions(ordered, bankStems), [ordered, bankStems]);
    const isFlagged = useCallback((id: string) => (flags.get(id)?.length ?? 0) > 0, [flags]);
    const flaggedCount = useMemo(() => ordered.filter((d) => isFlagged(d.id)).length, [ordered, isFlagged]);
    const visible = useMemo(() => {
        const sorted = [...ordered.filter((d) => isFlagged(d.id)), ...ordered.filter((d) => !isFlagged(d.id))];
        return flaggedOnly ? sorted.filter((d) => isFlagged(d.id)) : sorted;
    }, [ordered, isFlagged, flaggedOnly]);

    const lastIndexRef = useRef(0);
    const cursorIndex = Math.max(0, visible.findIndex((d) => d.id === cursorId));
    const current = visible.length > 0 ? visible[Math.min(cursorIndex, visible.length - 1)] : null;
    useEffect(() => {
        if (visible.length === 0) { setCursorId(null); return; }
        if (!cursorId || !visible.some((d) => d.id === cursorId)) {
            setCursorId(visible[Math.min(lastIndexRef.current, visible.length - 1)].id);
        }
    }, [visible, cursorId]);
    useEffect(() => {
        const i = visible.findIndex((d) => d.id === cursorId);
        if (i >= 0) lastIndexRef.current = i;
    }, [visible, cursorId]);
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
    const toggleSelect = (id: string) => setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });
    const allVisibleSelected = visible.length > 0 && selectedVisible.length === visible.length;
    const toggleSelectAll = () => setSelected((prev) => {
        const next = new Set(prev);
        if (allVisibleSelected) visible.forEach((d) => next.delete(d.id));
        else visible.forEach((d) => next.add(d.id));
        return next;
    });

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
            if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
            // The Generate page stays mounted (hidden) on other pages: its review must not take their keys.
            if (isHiddenSubtree(rootRef.current)) return;
            // Cards and questions reviewed on one screen: the card review owns the keys.
            if (document.querySelector('[data-testid="draft-review"]')) return;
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
            else if (k === ' ') { e.preventDefault(); toggleSelect(current.id); }
            else if (k === 'o' || k === 'O') { e.preventDefault(); setOpenSource((s) => (s === current.id ? null : current.id)); }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [visible, cursorIndex, current, accept, reject]);

    const flagLabel = (f: QuestionFlag) => {
        if (f.kind === 'duplicate') return t(f.against === 'bank' ? 'questions.flags.duplicate_bank' : 'questions.flags.duplicate_draft');
        return t(`questions.flags.${f.kind}`);
    };
    const deckSelectOptions = useMemo(() => [
        ...(onCreateDeck ? [{ value: NEW_DECK, label: t('drafts.new_deck') }] : []),
        ...deckOptions,
    ], [deckOptions, onCreateDeck, t]);

    return (
        <div className="draft-review qb-draft-review" data-testid="question-draft-review" ref={rootRef}>
            <div className="draft-review__toolbar">
                <label className="draft-review__check-all">
                    <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAll} aria-label={t('drafts.select_all')} disabled={visible.length === 0} />
                </label>
                <Select
                    containerClassName="draft-review__deck"
                    value={deckId}
                    onChange={(e) => {
                        if (e.target.value === NEW_DECK) onCreateDeck?.();
                        else onDeckChange(e.target.value);
                    }}
                    aria-label={t('questions.target_deck')}
                    placeholder={t('drafts.select_deck')}
                    options={deckSelectOptions}
                />
                <span className="draft-review__count" data-testid="question-review-count">
                    {selectedVisible.length > 0
                        ? t('drafts.selected_count', { count: selectedVisible.length })
                        : t('questions.review_count', { count: visible.length })}
                </span>
                <div className="draft-review__actions">
                    <Button variant={flaggedOnly ? 'primary' : 'ghost'} size="sm" onClick={() => setFlaggedOnly((v) => !v)} icon={<Filter size={14} />} aria-pressed={flaggedOnly} data-testid="question-flagged-only">
                        {t('drafts.flagged_only', { count: flaggedCount })}
                    </Button>
                    {selectedVisible.length > 0 ? (
                        <>
                            <Button variant="secondary" size="sm" icon={<X size={14} />} disabled={busy} onClick={() => void reject(selectedVisible)}>
                                {t('drafts.reject_selected', { count: selectedVisible.length })}
                            </Button>
                            <Button variant="primary" size="sm" icon={<Check size={14} />} disabled={busy} onClick={() => void accept(selectedVisible)}>
                                {t('questions.add_selected', { count: selectedVisible.length })}
                            </Button>
                        </>
                    ) : (
                        <Button variant="primary" size="sm" icon={<Check size={14} />} disabled={busy || visible.length === 0} onClick={() => void accept(visible.map((d) => d.id))} data-testid="question-accept-all">
                            {t('questions.add_all', { count: visible.length })}
                        </Button>
                    )}
                    {toolbarExtra}
                </div>
            </div>

            {visible.length === 0 ? (
                <div className="draft-review__empty">{flaggedOnly ? t('drafts.no_flagged') : t('questions.no_drafts')}</div>
            ) : (
                <ul className="draft-review__list" role="listbox" aria-label={t('questions.drafts_title')} aria-multiselectable="true">
                    {visible.map((d) => {
                        const dFlags = flags.get(d.id) ?? [];
                        const isCurrent = current?.id === d.id;
                        const showSource = openSource === d.id;
                        return (
                            <li
                                key={d.id}
                                ref={(el) => { if (el) rowRefs.current.set(d.id, el); else rowRefs.current.delete(d.id); }}
                                className={`draft-row${isCurrent ? ' is-current' : ''}${selected.has(d.id) ? ' is-selected' : ''}`}
                                role="option"
                                aria-selected={selected.has(d.id)}
                                aria-current={isCurrent ? 'true' : undefined}
                                data-testid="question-draft-row"
                                data-question-id={d.id}
                                onClick={() => setCursorId(d.id)}
                            >
                                <input type="checkbox" className="draft-row__check" checked={selected.has(d.id)} onChange={() => toggleSelect(d.id)} onClick={(e) => e.stopPropagation()} aria-label={t('drafts.select_one')} />
                                <div className="draft-row__body">
                                    <p className="qb-draft__stem">{d.stem}</p>
                                    <ol className="qb-draft__choices">
                                        {d.choices.map((c, i) => (
                                            <li key={i} className={i === d.correct_index ? 'is-correct' : ''}>
                                                <span className="qb-draft__letter">{choiceLetter(i)}</span> {c}
                                                {i === d.correct_index && <Check size={12} className="qb-draft__tick" aria-label={t('questions.correct_answer')} />}
                                            </li>
                                        ))}
                                    </ol>
                                    {d.explanation && <p className="qb-draft__explanation">{d.explanation}</p>}
                                    <div className="draft-row__meta">
                                        <span className="chip chip-violet">{t('questions.mcq_chip')}</span>
                                        {d.difficulty && <span className="chip chip-neutral">{t(`questions.difficulty_${d.difficulty}`)}</span>}
                                        {dFlags.map((f) => (
                                            <span
                                                key={f.kind}
                                                className={`chip ${SEVERE_QUESTION_FLAGS.has(f.kind) ? 'chip-rose' : 'chip-amber'}`}
                                                data-testid={`qflag-${f.kind}`}
                                                title={t(`questions.flags.${f.kind}_tip`)}
                                            >
                                                {flagLabel(f)}
                                            </span>
                                        ))}
                                        {d.source_doc_name && (
                                            <button type="button" className="draft-row__source-btn" onClick={(e) => { e.stopPropagation(); setOpenSource(showSource ? null : d.id); }} aria-expanded={showSource}>
                                                <FileText size={12} /> {showSource ? t('source.hide') : t('source.show')}
                                            </button>
                                        )}
                                    </div>
                                    {showSource && (
                                        <div className="draft-row__source">
                                            <SourcePanel variant="inline" docName={d.source_doc_name} sourceRef={d.source_ref} excerpt={d.source_excerpt} terms={keyTerms(d.choices[d.correct_index] ?? '')} />
                                        </div>
                                    )}
                                </div>
                                <div className="draft-row__actions" onClick={(e) => e.stopPropagation()}>
                                    <Button variant="icon" size="sm" className="text-danger" icon={<X size={14} />} disabled={busy} onClick={() => void reject([d.id])} title={`${t('drafts.reject')} (X)`} aria-label={t('drafts.reject')} />
                                    <Button variant="primary" size="sm" icon={<Plus size={14} />} disabled={busy} onClick={() => void accept([d.id])} title={`${t('questions.add_to_bank')} (A)`}>
                                        {t('questions.add_to_bank')}
                                    </Button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
