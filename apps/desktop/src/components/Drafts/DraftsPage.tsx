import { useState } from 'react';
import { Inbox, Sparkles, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useDrafts, draftKeys } from '../../hooks/useDrafts';
import { useQuestionDrafts } from '../../hooks/useQuestions';
import { useAuthStore } from '../../stores/authStore';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { clearDrafts } from '../../lib/draftQueries';
import { Button } from '../UI';
import DraftReviewContainer from './DraftReviewContainer';
import './DraftsPage.css';

/**
 * Drafts (SEKEL-165): every AI card waits here until someone accepts it into a
 * deck. No cap — the review screen scales with batch actions and keys.
 */
export default function DraftsPage() {
    const userId = useAuthStore((s) => s.user?.id ?? '');
    const { t } = useTranslation();
    const [searchParams] = useSearchParams();
    const queryClient = useQueryClient();
    const { data: drafts = [], isLoading } = useDrafts();
    const [confirmClear, setConfirmClear] = useState(false);
    const { goToDocuments } = useAppNavigation();
    const navigate = useNavigate();
    const { data: questionDrafts = [] } = useQuestionDrafts();

    const handleClear = async () => {
        if (!confirmClear) { setConfirmClear(true); return; }
        setConfirmClear(false);
        await clearDrafts(userId);
        await queryClient.invalidateQueries({ queryKey: draftKeys.all });
    };

    return (
        <div className="drafts-page">
            <div className="drafts-page-header">
                <div className="drafts-page-title">
                    <Inbox size={24} />
                    <h2>{t('drafts.title')}</h2>
                    {drafts.length > 0 && <span className="drafts-capacity">{drafts.length}</span>}
                </div>
                {drafts.length > 0 && (
                    <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void handleClear()}
                        onBlur={() => setConfirmClear(false)}
                        icon={<Trash2 size={14} />}
                    >
                        {confirmClear ? t('drafts.clear_all_confirm') : t('drafts.clear_all')}
                    </Button>
                )}
            </div>

            <p className="drafts-page-description text-muted">
                {t('drafts.page_description')}
            </p>

            {/* AI-written questions are reviewed in the question bank (SEKEL-172). */}
            {questionDrafts.length > 0 && (
                <div className="drafts-question-note" data-testid="drafts-question-note">
                    <span>{t('questions.drafts_waiting', { count: questionDrafts.length })}</span>
                    <Button variant="secondary" size="sm" onClick={() => navigate('/questions?tab=drafts')}>
                        {t('questions.review_drafts_cta', { count: questionDrafts.length })}
                    </Button>
                </div>
            )}

            {isLoading ? (
                <div className="drafts-loading">{t('common.loading')}</div>
            ) : drafts.length === 0 ? (
                <div className="drafts-empty" data-testid="drafts-empty">
                    <Inbox size={48} />
                    <h3>{t('drafts.empty')}</h3>
                    <p>{t('drafts.empty_hint')}</p>
                    {/* Empty states that act (SEKEL-166). */}
                    <Button
                        variant="primary"
                        onClick={() => goToDocuments(searchParams.get('deckId') ?? undefined)}
                        icon={<Sparkles size={16} />}
                        data-testid="drafts-empty-generate"
                    >
                        {t('drafts.empty_cta')}
                    </Button>
                </div>
            ) : (
                <DraftReviewContainer
                    userId={userId}
                    drafts={drafts}
                    initialDeckId={searchParams.get('deckId') ?? undefined}
                />
            )}
        </div>
    );
}
