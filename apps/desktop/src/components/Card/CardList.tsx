import { useState, useMemo } from 'react';
import { Plus, Trash2, Sparkles, AlertTriangle, Pencil, FileText, Flag } from 'lucide-react';
import { sanitize } from '../../lib/sanitize';
import { useTranslation } from 'react-i18next';
import { useCardsByDeck, useCardTriage, useUnsuspendDeck } from '../../hooks/useDecks';
import { useDeleteNote } from '../../hooks/useNotes';
import { useAuthStore } from '../../stores/authStore';
import { renderAnkiTemplate } from '../../lib/mediaResolver';
import type { CardWithNote } from '../../lib/queries';
import type { JoinedNote } from '@sekel/db';
import { Button, Modal, useToast } from '../UI';
import {
    FLAG_COLORS, TRIAGE_FILTERS, flagKey, isBuried, matchesTriageFilter,
    type CardTriagePatch, type TriageFilter,
} from '../../lib/cardTriage';
import { useCommandIntent } from '../../lib/commandPalette/intents';
import './CardList.css';

interface CardListProps {
    deckId: string;
    onAddCard: () => void;
    onGenerateAI?: () => void;
    onEdit?: (note: JoinedNote) => void;
}

export default function CardList({ deckId, onAddCard, onGenerateAI, onEdit }: CardListProps) {
    const { t } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id ?? '');
    const { data: cards = [], isLoading, error } = useCardsByDeck(deckId);
    const deleteNote = useDeleteNote();
    const [pendingDeleteNoteId, setPendingDeleteNoteId] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    // Triage (SEKEL-162): filter by suspended / buried / leech / flagged, select, bulk-act.
    const [filter, setFilter] = useState<TriageFilter>('all');
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const cardTriage = useCardTriage();
    const unsuspendDeck = useUnsuspendDeck();
    const { showToast } = useToast();

    // A command-palette card hit lands here with the list filtered to it (SEKEL-164).
    useCommandIntent(
        (i) => i.type === 'filter-cards' && i.deckId === deckId,
        (i) => { if (i.type === 'filter-cards') { setFilter('all'); setQuery(i.query); } },
    );

    // Search across the note's field values (question, answer, extras).
    const stripHtml = (s: string) => s.replace(/<[^>]*>/g, ' ');
    const now = new Date();
    const visible: CardWithNote[] = cards.filter((c) =>
        matchesTriageFilter(c, filter, now)
        && (!query.trim()
            || stripHtml(Object.values(c.note.fields).join(' ')).toLowerCase().includes(query.trim().toLowerCase())),
    );
    const filterCounts = useMemo(() => {
        const at = new Date();
        const counts = {} as Record<TriageFilter, number>;
        for (const f of TRIAGE_FILTERS) counts[f] = cards.filter((c) => matchesTriageFilter(c, f, at)).length;
        return counts;
    }, [cards]);
    // Selection only ever covers cards still in the list.
    const selectedIds = cards.filter((c) => selected.has(c.id)).map((c) => c.id);
    const allVisibleSelected = visible.length > 0 && visible.every((c) => selected.has(c.id));

    const toggleSelected = (id: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };
    const toggleSelectAllVisible = () => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (allVisibleSelected) visible.forEach((c) => next.delete(c.id));
            else visible.forEach((c) => next.add(c.id));
            return next;
        });
    };

    const runBulk = async (patch: CardTriagePatch) => {
        if (selectedIds.length === 0) return;
        try {
            const changed = await cardTriage.mutateAsync({ cardIds: selectedIds, patch });
            showToast(t('card.triage.bulk_done', { defaultValue: '{{count}} cards updated', count: changed }), 'success');
            setSelected(new Set());
        } catch {
            showToast(t('errors.generic', { defaultValue: 'Something went wrong — please try again' }), 'error');
        }
    };

    const handleUnsuspendAll = async () => {
        try {
            const changed = await unsuspendDeck.mutateAsync(deckId);
            showToast(t('card.triage.bulk_done', { defaultValue: '{{count}} cards updated', count: changed }), 'success');
        } catch {
            showToast(t('errors.generic', { defaultValue: 'Something went wrong — please try again' }), 'error');
        }
    };

    const handleDeleteConfirm = async () => {
        if (!pendingDeleteNoteId) return;
        await deleteNote.mutateAsync({ id: pendingDeleteNoteId, deckId });
        setPendingDeleteNoteId(null);
    };

    const renderSide = (template: string, fields: Record<string, string>, isAnki: boolean, isBack = false): string => {
        if (isAnki) {
            // Pass '' for frontHtml on back so {{FrontSide}} is stripped (we show front separately)
            return renderAnkiTemplate(template, fields, userId, isBack ? '' : undefined);
        }
        let content = template;
        Object.entries(fields).forEach(([key, value]) => {
            content = content.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value);
        });
        content = content.replace(/\{\{(?!c\d+::)[^}]+\}\}/g, '');
        return content;
    };

    if (isLoading) {
        return <div className="loading">{t('common.loading')}</div>;
    }

    if (error) {
        return <div className="error">{t('common.error')}</div>;
    }

    return (
        <div className="card-list">
            <Modal
                isOpen={!!pendingDeleteNoteId}
                onClose={() => setPendingDeleteNoteId(null)}
                title={t('modals.delete_card_title')}
                size="sm"
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setPendingDeleteNoteId(null)}>
                            {t('common.cancel')}
                        </Button>
                        <Button
                            variant="danger"
                            onClick={handleDeleteConfirm}
                            isLoading={deleteNote.isPending}
                            icon={<Trash2 size={15} />}
                        >
                            {t('card.delete_card')}
                        </Button>
                    </>
                }
            >
                <div className="card-delete-modal-body">
                    <div className="card-delete-modal-icon">
                        <AlertTriangle size={28} />
                    </div>
                    <p>{t('card.delete_confirm_message')}</p>
                    <ul className="delete-warning-list">
                        <li>{t('card.delete_warn_reviews')}</li>
                        <li>{t('card.delete_warn_classifications')}</li>
                    </ul>
                </div>
            </Modal>

            {cards.length === 0 ? (
                <div className="empty-state" data-testid="empty-cards">
                    <FileText size={40} className="empty-state__icon" />
                    <h4>{t('card.no_cards')}</h4>
                    <p className="text-muted">{t('card.no_cards_desc')}</p>
                    <div className="empty-actions">
                        <Button
                            variant="secondary"
                            onClick={onAddCard}
                            icon={<Plus size={16} />}
                        >
                            {t('modals.add_card_title')}
                        </Button>
                        <Button
                            variant="primary"
                            onClick={onGenerateAI}
                            icon={<Sparkles size={16} />}
                        >
                            {t('nav.generate')}
                        </Button>
                    </div>
                </div>
            ) : (
                <>
                    <div className="card-search-bar">
                        <div className="search-field">
                            <span className="search-icon" aria-hidden="true">⌕</span>
                            <input
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder={t('card.search_placeholder', { defaultValue: 'Search cards in this deck' })}
                                aria-label={t('card.search_placeholder', { defaultValue: 'Search cards in this deck' })}
                                data-testid="card-search"
                            />
                        </div>
                        <span className="card-search-count">{visible.length} / {cards.length}</span>
                    </div>
                    <div className="card-triage-bar" data-testid="card-triage-bar">
                        <div className="card-triage-filters" role="tablist" aria-label={t('card.triage.filter_label', { defaultValue: 'Filter cards' })}>
                            {TRIAGE_FILTERS.map((f) => (
                                <button
                                    key={f}
                                    type="button"
                                    role="tab"
                                    aria-selected={filter === f}
                                    className={`card-triage-filter${filter === f ? ' is-active' : ''}`}
                                    onClick={() => setFilter(f)}
                                    data-testid={`triage-filter-${f}`}
                                >
                                    {t(`card.triage.filter_${f}`)}
                                    {f !== 'all' && <span className="card-triage-filter__count">{filterCounts[f]}</span>}
                                </button>
                            ))}
                        </div>
                        {filterCounts.suspended > 0 && (
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={handleUnsuspendAll}
                                isLoading={unsuspendDeck.isPending}
                                data-testid="unsuspend-all-btn"
                            >
                                {t('card.triage.unsuspend_all', { defaultValue: 'Unsuspend all ({{count}})', count: filterCounts.suspended })}
                            </Button>
                        )}
                    </div>
                    {visible.length > 0 && (
                        <div className={`card-bulk-bar${selectedIds.length > 0 ? ' is-active' : ''}`} data-testid="card-bulk-bar">
                            <label className="card-bulk-bar__select">
                                <input
                                    type="checkbox"
                                    checked={allVisibleSelected}
                                    onChange={toggleSelectAllVisible}
                                    data-testid="select-all-visible"
                                />
                                {selectedIds.length > 0
                                    ? t('card.triage.selected_count', { defaultValue: '{{count}} selected', count: selectedIds.length })
                                    : t('card.triage.select_all', { defaultValue: 'Select all' })}
                            </label>
                            {selectedIds.length > 0 && (
                                <div className="card-bulk-bar__actions">
                                    <Button variant="secondary" size="sm" onClick={() => runBulk({ suspended: 1 })} disabled={cardTriage.isPending} data-testid="bulk-suspend">
                                        {t('card.triage.bulk_suspend', { defaultValue: 'Suspend' })}
                                    </Button>
                                    <Button variant="secondary" size="sm" onClick={() => runBulk({ suspended: 0 })} disabled={cardTriage.isPending} data-testid="bulk-unsuspend">
                                        {t('card.triage.bulk_unsuspend', { defaultValue: 'Unsuspend' })}
                                    </Button>
                                    <Button variant="secondary" size="sm" onClick={() => runBulk({ buried_until: null })} disabled={cardTriage.isPending} data-testid="bulk-unbury">
                                        {t('card.triage.bulk_unbury', { defaultValue: 'Unbury' })}
                                    </Button>
                                    <Button variant="secondary" size="sm" onClick={() => runBulk({ flag: 0 })} disabled={cardTriage.isPending} data-testid="bulk-clear-flag">
                                        {t('card.triage.bulk_clear_flag', { defaultValue: 'Clear flag' })}
                                    </Button>
                                    <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} data-testid="bulk-clear-selection">
                                        {t('card.triage.clear_selection', { defaultValue: 'Clear selection' })}
                                    </Button>
                                </div>
                            )}
                        </div>
                    )}
                    {visible.length === 0 ? (
                        <div className="empty-v2">
                            <p className="empty-v2__line">
                                {filter !== 'all' && !query.trim()
                                    ? t('card.triage.no_filtered', { defaultValue: 'No cards here' })
                                    : t('card.no_matches', { defaultValue: 'No cards match your search' })}
                            </p>
                        </div>
                    ) : (
                <div className="cards-grid" data-testid="cards-grid">
                    {visible.map((card: CardWithNote) => {
                        const isOcclusion = !!card.note.fields.Image && !!(card.note.fields.Rectangles || card.note.fields.Shapes);
                        const isAnki = card.note.note_type.anki_id !== null;
                        const template = card.note.note_type.card_templates[card.template_index];
                        const flag = flagKey(card.flag);
                        const buried = !card.suspended && isBuried(card, now);
                        const isSelected = selected.has(card.id);

                        return (
                            <div
                                key={card.id}
                                className={`card-item${card.suspended ? ' is-suspended' : ''}${isSelected ? ' is-selected' : ''}`}
                                data-testid={`card-${card.id}`}
                            >
                                <label className="card-item-select" title={t('card.triage.select', { defaultValue: 'Select' })}>
                                    <input
                                        type="checkbox"
                                        checked={isSelected}
                                        onChange={() => toggleSelected(card.id)}
                                        aria-label={t('card.triage.select', { defaultValue: 'Select' })}
                                        data-testid={`select-card-${card.id}`}
                                    />
                                </label>
                                <div className="card-item-main">
                                {(!!card.suspended || buried || !!card.is_leech || flag) && (
                                    <div className="card-item-badges">
                                        {!!card.suspended && <span className="chip chip-neutral" data-testid={`badge-suspended-${card.id}`}>{t('card.triage.badge_suspended', { defaultValue: 'Suspended' })}</span>}
                                        {buried && <span className="chip chip-neutral">{t('card.triage.badge_buried', { defaultValue: 'Buried' })}</span>}
                                        {!!card.is_leech && <span className="chip chip-rose" data-testid={`badge-leech-${card.id}`}>{t('card.triage.badge_leech', { defaultValue: 'Leech' })}</span>}
                                        {flag && (
                                            <span className="chip chip-neutral" title={t(`study.triage.flags.${flag}`)}>
                                                <Flag size={11} style={{ color: FLAG_COLORS[flag] }} />
                                            </span>
                                        )}
                                    </div>
                                )}
                                <div className="card-item-content">
                                    {isOcclusion ? (
                                        <>
                                            <div className="card-front">
                                                <span className="card-label">{t('card.front')}</span>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                    <img
                                                        src={card.note.fields.Image}
                                                        alt="Occlusion"
                                                        style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 'var(--radius)', flexShrink: 0 }}
                                                    />
                                                    <span style={{ fontSize: '0.9em' }}>
                                                        {(card.note.fields.Header || card.note.fields.Front)?.trim()
                                                            ? <span dangerouslySetInnerHTML={{ __html: sanitize(card.note.fields.Header || card.note.fields.Front) }} />
                                                            : <span className="text-muted" style={{ fontStyle: 'italic', fontSize: '0.85em' }}>{t('occlusion.title')} #{(parseInt(card.note.fields.ActiveIndex, 10) || 0) + 1}</span>
                                                        }
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="card-back">
                                                <span className="card-label">{t('card.back')}</span>
                                                {(card.note.fields.BackExtra || card.note.fields.Back)?.trim()
                                                    ? <p style={{ margin: 0 }} dangerouslySetInnerHTML={{ __html: sanitize(card.note.fields.BackExtra || card.note.fields.Back) }} />
                                                    : <span className="text-muted" style={{ fontSize: '0.85em', fontStyle: 'italic' }}>{t('occlusion.title')}</span>
                                                }
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            <div className="card-front" data-card-format={card.note.format ?? undefined}>
                                                <span className="card-label">{t('card.front')}</span>
                                                <p dangerouslySetInnerHTML={{ __html: sanitize(renderSide(template?.front_template ?? '{{Front}}', card.note.fields, isAnki)) }} />
                                            </div>
                                            <div className="card-back" data-card-format={card.note.format ?? undefined}>
                                                <span className="card-label">{t('card.back')}</span>
                                                <p dangerouslySetInnerHTML={{ __html: sanitize(renderSide(template?.back_template ?? '{{Back}}', card.note.fields, isAnki, true)) }} />
                                            </div>
                                        </>
                                    )}
                                </div>
                                </div>
                                <div className="card-item-actions">
                                    {onEdit && (
                                        <Button
                                            variant="icon"
                                            onClick={() => onEdit(card.note)}
                                            aria-label={t('card.edit_card')}
                                            title={t('card.edit_card')}
                                            data-testid={`edit-card-${card.id}`}
                                            icon={<Pencil size={16} />}
                                        />
                                    )}
                                    <Button
                                        variant="icon"
                                        className="btn-danger"
                                        onClick={() => setPendingDeleteNoteId(card.note.id)}
                                        aria-label={t('card.delete_card')}
                                        title={t('card.delete_card')}
                                        data-testid={`delete-card-${card.id}`}
                                        icon={<Trash2 size={16} />}
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>
                    )}
                </>
            )}
        </div>
    );
}
