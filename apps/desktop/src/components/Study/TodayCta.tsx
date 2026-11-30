import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Play, Zap } from 'lucide-react';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { useDueInWindow } from '../../hooks/useDecks';
import type { TodayStudyPlan } from '../../hooks/useTodayStudyPlan';
import { estimateMinutes, QUICK_SESSION_CARDS } from '../../lib/studyBudget';
import { tomorrowWindow } from '../../lib/sessionRecap';
import './TodayCta.css';

interface TodayCtaProps {
    plan: TodayStudyPlan;
}

/** Minutes a Quick 5 session takes at the shared per-card estimate. */
const QUICK_MINUTES = estimateMinutes(QUICK_SESSION_CARDS);

/**
 * The single "today" call to action (SEKEL-161) shown at the top of the
 * Dashboard and the Study Hub. One label, one session: "Review N cards · ~M min"
 * launches the plan-scoped cross-deck Review-All session; "Quick 5" launches
 * the most urgent ~20 of those cards (Fogg: lower the ability barrier with a
 * minimum viable session). When nothing is due it says so and offers the
 * honest next step instead of a dead button.
 */
export default function TodayCta({ plan }: TodayCtaProps) {
    const { t } = useTranslation();
    const { goToCrossDeckSession, goToPlan, goToDecks } = useAppNavigation();
    const [showTomorrow, setShowTomorrow] = useState(false);
    const tomorrow = tomorrowWindow();
    const { data: dueTomorrow } = useDueInWindow(plan.scopeDeckIds, tomorrow.from, tomorrow.to, showTomorrow);

    if (plan.isLoading || plan.scopedDecks.length === 0) return null;

    const start = () => goToCrossDeckSession({ scope: plan.scope });
    const startQuick = () => goToCrossDeckSession({ scope: plan.scope, limit: QUICK_SESSION_CARDS });

    if (plan.caughtUp || plan.dueCount === 0) {
        const learningLeft = plan.totalLearning;
        return (
            <section className="today-cta today-cta--done" data-testid="today-cta" data-state="caught-up">
                <CheckCircle2 size={22} className="today-cta__done-icon" />
                <div className="today-cta__body">
                    <p className="today-cta__title">{t('todayCta.caught_up', { defaultValue: "You're caught up" })}</p>
                    <p className="today-cta__desc">
                        {learningLeft > 0
                            ? t('todayCta.caught_up_learning', { count: learningLeft })
                            : t('todayCta.caught_up_desc')}
                    </p>
                    {showTomorrow && (
                        <p className="today-cta__desc today-cta__tomorrow" data-testid="today-cta-tomorrow">
                            {dueTomorrow == null
                                ? '…'
                                : dueTomorrow === 0
                                    ? t('todayCta.due_tomorrow_none')
                                    : t('todayCta.due_tomorrow', { count: dueTomorrow, min: estimateMinutes(dueTomorrow) })}
                        </p>
                    )}
                </div>
                <div className="today-cta__actions">
                    {learningLeft > 0 && (
                        <button className="today-cta__btn today-cta__btn--secondary" onClick={start} data-testid="today-cta-finish-learning">
                            {t('todayCta.finish_learning', { count: learningLeft })}
                        </button>
                    )}
                    {plan.unseenNew > 0 ? (
                        <button
                            className="today-cta__btn today-cta__btn--secondary"
                            onClick={() => (plan.hasPlan ? goToPlan() : goToDecks())}
                            data-testid="today-cta-study-new"
                        >
                            {t('todayCta.study_new')}
                        </button>
                    ) : (
                        !showTomorrow && (
                            <button
                                className="today-cta__btn today-cta__btn--secondary"
                                onClick={() => setShowTomorrow(true)}
                                data-testid="today-cta-preview-tomorrow"
                            >
                                {t('todayCta.preview_tomorrow')}
                            </button>
                        )
                    )}
                </div>
            </section>
        );
    }

    const showQuick = plan.dueCount > QUICK_SESSION_CARDS;
    return (
        <section className="today-cta" data-testid="today-cta" data-state="due">
            <div className="today-cta__body">
                <p className="today-cta__eyebrow">{t('todayCta.eyebrow')}</p>
                <p className="today-cta__split">
                    {t('todayCta.split', {
                        newCount: plan.totalNew,
                        learning: plan.totalLearning,
                        review: plan.totalReview,
                    })}
                </p>
            </div>
            <div className="today-cta__actions">
                <button className="today-cta__btn today-cta__btn--primary" onClick={start} data-testid="today-cta-start">
                    <Play size={16} />
                    {t('todayCta.review_n', { count: plan.dueCount, min: plan.estMinutes })}
                </button>
                {showQuick && (
                    <button
                        className="today-cta__btn today-cta__btn--secondary"
                        onClick={startQuick}
                        data-testid="today-cta-quick"
                        title={t('todayCta.quick_tooltip', { count: QUICK_SESSION_CARDS })}
                    >
                        <Zap size={15} />
                        {t('todayCta.quick', { min: QUICK_MINUTES })}
                    </button>
                )}
            </div>
        </section>
    );
}
