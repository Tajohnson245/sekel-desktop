import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Library, Check } from 'lucide-react';
import { Modal, Button, Loader, useToast } from '../UI';
import { useExamList, useUpsertExamProfile } from '../../hooks/useExamProfile';
import { useDecks } from '../../hooks/useDecks';
import { fetchAllCardsForDeck } from '../../lib/queries';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { useAuthStore } from '../../stores/authStore';
import { useStudyPlan } from '../../hooks/useStudyPlan';
import { validateStudyPlan, type StudyPlan } from '../../lib/studyPlan';
import StudyPlanForm from '../StudyPlan/StudyPlanForm';
import './ExamOnboardingModal.css';

interface ExamOnboardingModalProps {
    isOpen: boolean;
    onClose: () => void;
    onComplete: () => void;
}

export function ExamOnboardingModal({ isOpen, onClose, onComplete }: ExamOnboardingModalProps) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const userId = useAuthStore(s => s.user?.id);

    const { data: exams = [], isLoading: examsLoading } = useExamList();
    const { data: decks = [], isLoading: decksLoading } = useDecks();
    const upsertProfile = useUpsertExamProfile();
    const { goToDecks } = useAppNavigation();

    const studyPlan = useStudyPlan();

    const [step, setStep] = useState<'select-exam' | 'select-deck' | 'pick-date' | 'study-plan'>('select-exam');
    const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
    const [selectedDeckIds, setSelectedDeckIds] = useState<string[]>([]);
    const [examDate, setExamDate] = useState('');
    const [skipDate, setSkipDate] = useState(false);
    // Implementation intention (SEKEL-166): "When and where will you study?"
    const [planDraft, setPlanDraft] = useState<StudyPlan>(() => studyPlan.plan ?? studyPlan.defaults);
    const [planRemind, setPlanRemind] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const selectedExam = exams.find(e => e.id === selectedExamId);

    const toggleDeck = (deckId: string) => {
        setSelectedDeckIds(prev =>
            prev.includes(deckId) ? prev.filter(id => id !== deckId) : [...prev, deckId]
        );
    };

    const handleReset = () => {
        setStep('select-exam');
        setSelectedExamId(null);
        setSelectedDeckIds([]);
        setExamDate('');
        setSkipDate(false);
        setPlanDraft(studyPlan.plan ?? studyPlan.defaults);
        setPlanRemind(true);
        setIsSubmitting(false);
    };

    const handleClose = () => {
        handleReset();
        onClose();
    };

    const handleGoToDecks = () => {
        handleReset();
        onClose();
        goToDecks();
    };

    const noDecks = !decksLoading && decks.length === 0;

    /** Leaves the date step: on to the study-plan step. */
    const goToPlanStep = (skip: boolean) => {
        setSkipDate(skip);
        setStep('study-plan');
    };

    /** `withPlan` false = the study-plan step was skipped. */
    const handleSubmit = async (withPlan: boolean) => {
        if (!userId || !selectedExamId || !selectedExam || selectedDeckIds.length === 0) return;
        if (withPlan && validateStudyPlan(planDraft)) return;
        setIsSubmitting(true);

        try {
            const dateValue = skipDate ? null : examDate || null;
            await upsertProfile.mutateAsync({
                userId,
                examId: selectedExamId,
                examDate: dateValue,
            });

            // Fire-and-forget background classification across all selected decks
            const cardIdLists = await Promise.all(
                selectedDeckIds.map(deckId => fetchAllCardsForDeck(deckId).then(cards => cards.map(c => c.id)))
            );
            const cardIds = cardIdLists.flat();
            if (cardIds.length > 0) {
                // Fire-and-forget, but guard the rejection so a failed start (e.g.
                // signed out, which throws up-front) can't become an unhandled
                // promise rejection. The user can re-run from Profile → Study.
                void window.electronAPI.yield.classifyBatch(cardIds, selectedExam.exam_key)
                    .catch(err => console.error('[onboarding] classification failed to start:', err));
            }

            if (withPlan) {
                try {
                    await studyPlan.save(planDraft, { remind: planRemind });
                } catch {
                    // The exam is set up; only the plan failed — it can be set later.
                    showToast(t('studyPlan.save_error'), 'error');
                }
            }

            showToast(t('exam.onboarding_complete'), 'success');
            handleReset();
            onComplete();
        } catch {
            showToast(t('exam.onboarding_error'), 'error');
            setIsSubmitting(false);
        }
    };

    const renderStepOne = () => {
        if (examsLoading) {
            return (
                <div className="exam-onboarding-loading">
                    <Loader />
                </div>
            );
        }

        return (
            <div className="exam-onboarding-content">
                <p className="exam-onboarding-prompt">{t('exam.select_exam_prompt')}</p>
                <ul className="exam-list">
                    {exams.map(exam => (
                        <li key={exam.id}>
                            <button
                                type="button"
                                className={`exam-list-item ${selectedExamId === exam.id ? 'selected' : ''}`}
                                onClick={() => setSelectedExamId(exam.id)}
                            >
                                {exam.label}
                            </button>
                        </li>
                    ))}
                </ul>
            </div>
        );
    };

    const renderStepDeck = () => {
        if (decksLoading) {
            return (
                <div className="exam-onboarding-loading">
                    <Loader />
                </div>
            );
        }

        if (noDecks) {
            return (
                <div className="exam-onboarding-content exam-onboarding-empty">
                    <Library size={40} className="exam-onboarding-empty-icon" />
                    <h4 className="exam-onboarding-empty-title">No decks yet</h4>
                    <p className="exam-onboarding-prompt">
                        Create at least one deck before setting up your exam. Your decks are what gets classified against the exam blueprint.
                    </p>
                </div>
            );
        }

        return (
            <div className="exam-onboarding-content">
                <p className="exam-onboarding-prompt">{t('exam.select_deck_prompt')}</p>
                <ul className="exam-list">
                    {decks.map(deck => {
                        const isSelected = selectedDeckIds.includes(deck.id);
                        return (
                            <li key={deck.id}>
                                <button
                                    type="button"
                                    className={`exam-list-item exam-list-item--multi ${isSelected ? 'selected' : ''}`}
                                    onClick={() => toggleDeck(deck.id)}
                                    aria-pressed={isSelected}
                                >
                                    <span className={`exam-deck-checkbox ${isSelected ? 'checked' : ''}`} aria-hidden="true">
                                        {isSelected && <Check size={14} strokeWidth={3} />}
                                    </span>
                                    <span className="exam-deck-name">{deck.name}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </div>
        );
    };

    const renderStepDate = () => (
        <div className="exam-onboarding-content">
            <p className="exam-onboarding-prompt">{t('exam.date_prompt')}</p>
            <input
                type="date"
                className="field-input exam-date-input"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                min={new Date().toISOString().split('T')[0]}
            />
            <p className="text-muted exam-date-hint">{t('exam.date_hint')}</p>
        </div>
    );

    const renderStepPlan = () => (
        <div className="exam-onboarding-content">
            <p className="exam-onboarding-prompt">{t('studyPlan.intro')}</p>
            <StudyPlanForm value={planDraft} onChange={setPlanDraft} remind={planRemind} onRemindChange={setPlanRemind} />
        </div>
    );

    const stepOneFooter = (
        <>
            <Button variant="secondary" onClick={handleClose}>
                {t('common.cancel')}
            </Button>
            <Button
                variant="primary"
                onClick={() => setStep('select-deck')}
                disabled={selectedExamId === null}
            >
                {t('exam.next')}
            </Button>
        </>
    );

    const stepDeckFooter = noDecks ? (
        <>
            <Button variant="secondary" onClick={handleClose}>
                {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={handleGoToDecks}>
                Go to Decks
            </Button>
        </>
    ) : (
        <>
            <Button variant="secondary" onClick={() => setStep('select-exam')}>
                {t('exam.back')}
            </Button>
            <Button
                variant="primary"
                onClick={() => setStep('pick-date')}
                disabled={selectedDeckIds.length === 0}
            >
                {t('exam.next')}
            </Button>
        </>
    );

    const stepDateFooter = (
        <>
            <Button variant="secondary" onClick={() => setStep('select-deck')}>
                {t('exam.back')}
            </Button>
            <Button
                variant="secondary"
                onClick={() => goToPlanStep(true)}
            >
                {t('exam.date_skip')}
            </Button>
            <Button
                variant="primary"
                onClick={() => goToPlanStep(false)}
                disabled={!examDate}
            >
                {t('exam.next')}
            </Button>
        </>
    );

    const stepPlanFooter = (
        <>
            <Button variant="secondary" onClick={() => setStep('pick-date')} disabled={isSubmitting}>
                {t('exam.back')}
            </Button>
            <Button
                variant="secondary"
                onClick={() => handleSubmit(false)}
                disabled={isSubmitting}
                data-testid="plan-skip"
            >
                {t('studyPlan.skip')}
            </Button>
            <Button
                variant="primary"
                onClick={() => handleSubmit(true)}
                disabled={isSubmitting || validateStudyPlan(planDraft) !== null}
                isLoading={isSubmitting}
                data-testid="plan-confirm"
            >
                {t('exam.confirm')}
            </Button>
        </>
    );

    const stepTitles = {
        'select-exam': t('exam.onboarding_step_exam'),
        'select-deck': t('exam.onboarding_step_deck'),
        'pick-date': t('exam.onboarding_step_date'),
        'study-plan': t('exam.onboarding_step_plan'),
    };

    const stepFooters = {
        'select-exam': stepOneFooter,
        'select-deck': stepDeckFooter,
        'pick-date': stepDateFooter,
        'study-plan': stepPlanFooter,
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={handleClose}
            title={stepTitles[step]}
            footer={stepFooters[step]}
            size="md"
        >
            {step === 'select-exam' && renderStepOne()}
            {step === 'select-deck' && renderStepDeck()}
            {step === 'pick-date' && renderStepDate()}
            {step === 'study-plan' && renderStepPlan()}
        </Modal>
    );
}
