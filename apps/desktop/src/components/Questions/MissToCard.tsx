import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Undo2, CheckCircle } from 'lucide-react';
import type { Question } from '@sekel/db';
import type { RelatedCardHit } from '../../types/electron';
import { useAuthStore } from '../../stores/authStore';
import { useSaveDrafts } from '../../hooks/useDrafts';
import { questionToCardDraft } from '../../lib/questionDrafts';
import { Button, useToast } from '../UI';

/**
 * Miss → card (SEKEL-172). After a wrong answer: "Find related cards"
 * searches the user's cards for the question's key terms — suspended ones can
 * be unsuspended on the spot (the AnKing "unsuspend cards for missed
 * questions" workflow) — and "Make this a card" drafts a Basic card from the
 * question's key fact into the curated drafts.
 */
export default function MissToCard({ question }: { question: Question }) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const qc = useQueryClient();
    const userId = useAuthStore((s) => s.user?.id);
    const saveDrafts = useSaveDrafts();
    const [hits, setHits] = useState<RelatedCardHit[] | null>(null);
    const [searching, setSearching] = useState(false);
    const [drafted, setDrafted] = useState(false);
    const [unsuspended, setUnsuspended] = useState<Set<string>>(new Set());

    const makeCard = async () => {
        try {
            await saveDrafts.mutateAsync([questionToCardDraft(question)]);
            setDrafted(true);
            showToast(t('questions.card_drafted_toast'), 'success');
        } catch {
            showToast(t('questions.action_failed'), 'error');
        }
    };

    const findRelated = async () => {
        if (!userId) return;
        setSearching(true);
        try {
            setHits(await window.electronAPI.questions.findRelatedCards(userId, question.id));
        } catch {
            showToast(t('questions.action_failed'), 'error');
        } finally {
            setSearching(false);
        }
    };

    const unsuspend = async (hit: RelatedCardHit) => {
        if (!userId || hit.suspendedCardIds.length === 0) return;
        try {
            await window.electronAPI.db.updateCardTriage(userId, hit.suspendedCardIds, { suspended: 0 });
            setUnsuspended((prev) => new Set([...prev, hit.noteId]));
            void qc.invalidateQueries();
            showToast(t('questions.unsuspended_toast', { count: hit.suspendedCardIds.length }), 'success');
        } catch {
            showToast(t('questions.action_failed'), 'error');
        }
    };

    return (
        <div className="qb-miss" data-testid="miss-to-card">
            <div className="qb-miss__actions">
                <Button
                    variant="secondary"
                    size="sm"
                    icon={drafted ? <CheckCircle size={14} /> : <Plus size={14} />}
                    onClick={() => void makeCard()}
                    disabled={drafted || saveDrafts.isPending}
                    data-testid="make-card"
                >
                    {drafted ? t('questions.card_drafted') : t('questions.make_card')}
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    icon={<Search size={14} />}
                    onClick={() => void findRelated()}
                    isLoading={searching}
                    data-testid="find-related"
                >
                    {t('questions.find_related')}
                </Button>
            </div>
            {hits !== null && (
                hits.length === 0 ? (
                    <p className="qb-miss__empty" data-testid="related-empty">{t('questions.related_none')}</p>
                ) : (
                    <ul className="qb-miss__list" data-testid="related-list">
                        {hits.map((h) => {
                            const suspended = h.suspendedCardIds.length > 0 && !unsuspended.has(h.noteId);
                            return (
                                <li key={h.noteId} className="qb-miss__hit" data-testid="related-hit">
                                    <div className="qb-miss__hit-text">
                                        <span className="qb-miss__snippet">{h.snippet}</span>
                                        <span className="qb-miss__deck">{h.deckName}</span>
                                    </div>
                                    {suspended ? (
                                        <Button variant="primary" size="sm" icon={<Undo2 size={14} />} onClick={() => void unsuspend(h)} data-testid="unsuspend">
                                            {t('questions.unsuspend', { count: h.suspendedCardIds.length })}
                                        </Button>
                                    ) : (
                                        <span className="chip chip-teal">
                                            {unsuspended.has(h.noteId) ? t('questions.unsuspended') : t('questions.in_rotation')}
                                        </span>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                )
            )}
        </div>
    );
}
