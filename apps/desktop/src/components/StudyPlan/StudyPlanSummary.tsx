import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarClock } from 'lucide-react';
import { useStudyPlan } from '../../hooks/useStudyPlan';
import { formatPlanSentence } from '../../lib/studyPlan';
import StudyPlanModal from './StudyPlanModal';
import './StudyPlan.css';

/**
 * Dashboard line under today's CTA (SEKEL-166): "Your plan: When it's 7:30 PM
 * at the library, I'll do my SEKEL review (~20 min). Edit". Without a plan it
 * offers to make one.
 */
export default function StudyPlanSummary() {
    const { t, i18n } = useTranslation();
    const { plan } = useStudyPlan();
    const [open, setOpen] = useState(false);

    return (
        <>
            <div className="study-plan-summary" data-testid="study-plan-summary">
                <CalendarClock size={16} aria-hidden className="study-plan-summary__icon" />
                {plan ? (
                    <span>
                        <span className="study-plan-summary__label">{t('studyPlan.your_plan')}</span>{' '}
                        <span data-testid="study-plan-summary-sentence">
                            {formatPlanSentence(plan, (k, o) => String(t(k, o as never)), i18n.language)}
                        </span>
                    </span>
                ) : (
                    <span>{t('studyPlan.no_plan')}</span>
                )}
                <button
                    type="button"
                    className="study-plan-summary__edit"
                    onClick={() => setOpen(true)}
                    data-testid="study-plan-edit"
                >
                    {plan ? t('studyPlan.edit') : t('studyPlan.make_plan')} →
                </button>
            </div>
            {open && <StudyPlanModal isOpen onClose={() => setOpen(false)} />}
        </>
    );
}
