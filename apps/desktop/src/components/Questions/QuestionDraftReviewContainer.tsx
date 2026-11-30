import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Question, QuestionInsert } from '@sekel/db';
import { useDecks } from '../../hooks/useDecks';
import { useAcceptQuestionDrafts, useBankQuestions, useDeleteQuestions, useSaveQuestions } from '../../hooks/useQuestions';
import { useToast } from '../UI';
import DeckEditor from '../Deck/DeckEditor';
import QuestionDraftReview from './QuestionDraftReview';

function toInsert(q: Question): QuestionInsert {
    return {
        id: q.id,
        created_at: q.created_at,
        stem: q.stem,
        choices: q.choices,
        correct_index: q.correct_index,
        explanation: q.explanation,
        rationales: q.rationales,
        difficulty: q.difficulty,
        concept: q.concept,
        exam_key: q.exam_key,
        system_key: q.system_key,
        tags: q.tags,
        status: 'draft',
        source_doc_name: q.source_doc_name,
        source_ref: q.source_ref,
        source_excerpt: q.source_excerpt,
    };
}

/**
 * Wires the question-draft review to the database: deck choice (with "New
 * deck…"), the bank's stems for the duplicate check, batch accept into the
 * bank, reject with an Undo toast.
 */
export default function QuestionDraftReviewContainer({ userId, drafts, initialDeckId, toolbarExtra, onAccepted }: {
    userId: string;
    drafts: Question[];
    initialDeckId?: string;
    toolbarExtra?: ReactNode;
    onAccepted?: (count: number, deckId: string) => void;
}) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const { data: decks = [] } = useDecks();
    const { data: bank = [] } = useBankQuestions();
    const [deckId, setDeckId] = useState(initialDeckId ?? '');
    const [showDeckEditor, setShowDeckEditor] = useState(false);
    const accept = useAcceptQuestionDrafts();
    const remove = useDeleteQuestions();
    const save = useSaveQuestions();
    const deckOptions = useMemo(() => decks.map((d) => ({ value: d.id, label: d.name })), [decks]);
    const bankStems = useMemo(() => bank.map((q) => q.stem), [bank]);

    const handleAccept = async (ids: string[]) => {
        if (!deckId) return;
        try {
            const n = await accept.mutateAsync({ ids, deckId });
            const deckName = decks.find((d) => d.id === deckId)?.name ?? '';
            showToast(t('questions.accepted_toast', { count: n, deck: deckName }), 'success');
            onAccepted?.(n, deckId);
        } catch {
            showToast(t('questions.action_failed'), 'error');
        }
    };

    const handleReject = async (ids: string[]) => {
        const removed = drafts.filter((d) => ids.includes(d.id));
        try {
            await remove.mutateAsync(ids);
            showToast(t('questions.rejected_toast', { count: removed.length }), 'success', {
                action: { label: t('drafts.undo'), onClick: () => { save.mutate(removed.map(toInsert)); } },
            });
        } catch {
            showToast(t('questions.action_failed'), 'error');
        }
    };

    return (
        <>
            <QuestionDraftReview
                drafts={drafts}
                bankStems={bankStems}
                deckId={deckId}
                onDeckChange={setDeckId}
                deckOptions={deckOptions}
                onCreateDeck={() => setShowDeckEditor(true)}
                onAccept={handleAccept}
                onReject={handleReject}
                onNeedDeck={() => showToast(t('drafts.choose_deck_first'), 'error')}
                busy={accept.isPending || remove.isPending || save.isPending}
                toolbarExtra={toolbarExtra}
            />
            {showDeckEditor && (
                <DeckEditor
                    userId={userId}
                    onClose={() => setShowDeckEditor(false)}
                    onSuccess={(deck) => { setDeckId(deck.id); setShowDeckEditor(false); }}
                />
            )}
        </>
    );
}
