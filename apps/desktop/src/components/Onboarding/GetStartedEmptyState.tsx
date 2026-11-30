import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Upload, FileText, Sparkles } from 'lucide-react';
import { useToast } from '../UI';
import { useAuthStore } from '../../stores/authStore';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { requestIntent } from '../../lib/commandPalette/intents';
import { sampleDeckForExam } from '../../lib/sampleDecks';
import './GetStartedEmptyState.css';

interface GetStartedEmptyStateProps {
    /** Where it renders — only changes the test id. */
    surface: 'dashboard' | 'decks';
}

/**
 * The empty Decks / Dashboard state (SEKEL-166). NN/g: empty states with
 * direct paths to the key task beat forced tutorials — so instead of "No decks
 * yet", three ways to a first review: import an Anki deck, generate cards from
 * a PDF or notes, or start studying a bundled sample deck right now.
 */
export default function GetStartedEmptyState({ surface }: GetStartedEmptyStateProps) {
    const { t, i18n } = useTranslation();
    const { showToast } = useToast();
    const location = useLocation();
    const queryClient = useQueryClient();
    const userId = useAuthStore((s) => s.user?.id ?? '');
    const { data: examProfile } = useExamProfile();
    const { goToDecks, goToDocuments, goToStudy } = useAppNavigation();
    const [creating, setCreating] = useState(false);

    const sample = sampleDeckForExam(examProfile?.exam_key);
    const examSpecific = sample.examKeys.length > 0;

    const handleImport = () => {
        // DeckList owns the import flow; ask it (it may not be mounted yet).
        if (location.pathname !== '/decks') goToDecks();
        requestIntent({ type: 'import' });
    };

    const handleSample = async () => {
        if (!userId || creating) return;
        setCreating(true);
        try {
            const res = await window.electronAPI.db.createSampleDeck(userId, sample.id, i18n.language);
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['decks'] }),
                queryClient.invalidateQueries({ queryKey: ['globalDueCount'] }),
                queryClient.invalidateQueries({ queryKey: ['study'] }),
            ]);
            showToast(t('getStarted.sample_added', { name: res.deckName, count: res.cardCount }), 'success');
            // Straight into the first review — time to first value.
            goToStudy(res.deckId);
        } catch {
            showToast(t('getStarted.sample_error'), 'error');
            setCreating(false);
        }
    };

    return (
        <section className="get-started" data-testid={`get-started-${surface}`} data-tour-id="get-started">
            <h2 className="get-started__title">{t('getStarted.title')}</h2>
            <p className="get-started__lead">{t('getStarted.lead')}</p>
            <div className="get-started__actions">
                <button type="button" className="get-started__action" onClick={handleImport} data-testid="get-started-import">
                    <Upload size={22} aria-hidden className="get-started__icon" />
                    <span className="get-started__label">{t('getStarted.import_title')}</span>
                    <span className="get-started__desc">{t('getStarted.import_desc')}</span>
                </button>
                <button type="button" className="get-started__action" onClick={() => goToDocuments()} data-testid="get-started-generate">
                    <FileText size={22} aria-hidden className="get-started__icon" />
                    <span className="get-started__label">{t('getStarted.generate_title')}</span>
                    <span className="get-started__desc">{t('getStarted.generate_desc')}</span>
                </button>
                <button
                    type="button"
                    className="get-started__action get-started__action--primary"
                    onClick={() => void handleSample()}
                    disabled={creating}
                    aria-busy={creating}
                    data-testid="get-started-sample"
                >
                    <Sparkles size={22} aria-hidden className="get-started__icon" />
                    <span className="get-started__label">
                        {examSpecific && examProfile
                            ? t('getStarted.sample_exam_title', { exam: examProfile.exam_label })
                            : t('getStarted.sample_title')}
                    </span>
                    <span className="get-started__desc">
                        {creating
                            ? t('getStarted.sample_creating')
                            : examSpecific
                                ? t('getStarted.sample_exam_desc')
                                : t('getStarted.sample_desc')}
                    </span>
                </button>
            </div>
        </section>
    );
}
