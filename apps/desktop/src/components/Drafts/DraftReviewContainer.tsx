import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DraftCard, DraftCardInsert } from '../../lib/types';
import type { SplitDraft } from '../../lib/draftQuality';
import { useAcceptDrafts, useDeleteDrafts, useSaveDrafts, useUpdateDraft } from '../../hooks/useDrafts';
import { useDecks } from '../../hooks/useDecks';
import { useNotesByDeck } from '../../hooks/useNotes';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useToast } from '../UI';
import DeckEditor from '../Deck/DeckEditor';
import DraftReview from './DraftReview';

interface DraftReviewContainerProps {
    userId: string;
    drafts: DraftCard[];
    initialDeckId?: string;
    toolbarExtra?: ReactNode;
    /** Called after drafts were accepted (e.g. so the generator can track progress). */
    onAccepted?: (count: number, deckId: string) => void;
}

function toInsert(d: DraftCard): DraftCardInsert {
    return {
        id: d.id,
        created_at: d.created_at,
        front: d.front,
        back: d.back,
        source: d.source,
        format: d.format ?? null,
        source_doc_name: d.source_doc_name ?? null,
        source_ref: d.source_ref ?? null,
        source_excerpt: d.source_excerpt ?? null,
    };
}

/**
 * Wires the drafts review to the database: deck choice (with "New deck…"),
 * the target deck's cards for the duplicate check, batch accept (with exam
 * classification of the new cards), reject with an Undo toast, inline edit
 * and "Split into cloze".
 */
export default function DraftReviewContainer({ userId, drafts, initialDeckId, toolbarExtra, onAccepted }: DraftReviewContainerProps) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const { data: decks = [] } = useDecks();
    const [deckId, setDeckId] = useState(initialDeckId ?? '');
    const [showDeckEditor, setShowDeckEditor] = useState(false);
    const { data: deckNotes = [] } = useNotesByDeck(deckId || null);
    const { data: examProfile } = useExamProfile();

    const acceptDrafts = useAcceptDrafts();
    const deleteDrafts = useDeleteDrafts();
    const saveDrafts = useSaveDrafts();
    const updateDraft = useUpdateDraft();

    const deckOptions = useMemo(() => decks.map((d) => ({ value: d.id, label: d.name })), [decks]);
    const existingFronts = useMemo(
        () => deckNotes.map((n) => String(n.fields?.Front ?? Object.values(n.fields ?? {})[0] ?? '')),
        [deckNotes],
    );
    const busy = acceptDrafts.isPending || deleteDrafts.isPending || saveDrafts.isPending;

    const handleAccept = async (ids: string[]) => {
        if (!deckId) return;
        try {
            const result = await acceptDrafts.mutateAsync({ ids, deckId });
            const deckName = decks.find((d) => d.id === deckId)?.name ?? '';
            showToast(t('drafts.accepted_toast', { count: result.accepted, deck: deckName }), 'success');
            onAccepted?.(result.accepted, deckId);
            // Plan coverage counts classified cards; never block on it.
            if (examProfile?.exam_key && result.cardIds.length > 0) {
                void window.electronAPI.yield.classifyBatch(result.cardIds, examProfile.exam_key)
                    .catch((err) => console.error('[drafts] classification failed:', err));
            }
        } catch {
            showToast(t('errors.add_card'), 'error');
        }
    };

    const handleReject = async (ids: string[]) => {
        const removed = drafts.filter((d) => ids.includes(d.id));
        try {
            await deleteDrafts.mutateAsync(ids);
            showToast(t('drafts.rejected_toast', { count: removed.length }), 'success', {
                action: {
                    label: t('drafts.undo'),
                    onClick: () => { saveDrafts.mutate(removed.map(toInsert)); },
                },
            });
        } catch {
            showToast(t('drafts.action_failed'), 'error');
        }
    };

    const handleEdit = async (id: string, updates: { front: string; back: string }) => {
        try {
            await updateDraft.mutateAsync({ id, updates });
        } catch {
            showToast(t('drafts.action_failed'), 'error');
        }
    };

    const handleSplit = async (id: string, parts: SplitDraft[]) => {
        const d = drafts.find((x) => x.id === id);
        if (!d || parts.length === 0) return;
        try {
            // Same creation time as the original so the parts stay where it was.
            await saveDrafts.mutateAsync(parts.map((p) => ({
                front: p.front,
                back: p.back,
                format: p.format,
                source: d.source,
                source_doc_name: d.source_doc_name ?? null,
                source_ref: d.source_ref ?? null,
                source_excerpt: d.source_excerpt ?? null,
                created_at: d.created_at,
            })));
            await deleteDrafts.mutateAsync([id]);
            showToast(t('drafts.split_toast', { count: parts.length }), 'success');
        } catch {
            showToast(t('drafts.action_failed'), 'error');
        }
    };

    return (
        <>
            <DraftReview
                drafts={drafts}
                deckId={deckId}
                onDeckChange={setDeckId}
                deckOptions={deckOptions}
                onCreateDeck={() => setShowDeckEditor(true)}
                existingFronts={existingFronts}
                onAccept={handleAccept}
                onReject={handleReject}
                onEdit={handleEdit}
                onSplit={handleSplit}
                onNeedDeck={() => showToast(t('drafts.choose_deck_first'), 'error')}
                busy={busy}
                toolbarExtra={toolbarExtra}
            />
            {showDeckEditor && (
                <DeckEditor
                    userId={userId}
                    onClose={() => setShowDeckEditor(false)}
                    onSuccess={(deck) => {
                        setDeckId(deck.id);
                        setShowDeckEditor(false);
                    }}
                />
            )}
        </>
    );
}
