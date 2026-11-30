import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarClock } from 'lucide-react';
import { Button } from '../../UI';
import { useStudyPlan } from '../../../hooks/useStudyPlan';
import { formatPlanSentence } from '../../../lib/studyPlan';
import StudyPlanModal from '../../StudyPlan/StudyPlanModal';
import { useCommandIntent } from '../../../lib/commandPalette/intents';

/** Settings → Study: the study plan (SEKEL-166), editable any time. */
export function StudyPlanSetting() {
    const { t, i18n } = useTranslation();
    const { plan } = useStudyPlan();
    const [open, setOpen] = useState(false);
    // Palette: "Edit study plan time".
    useCommandIntent((i) => i.type === 'edit-study-plan', () => setOpen(true));

    return (
        <div className="profile-field profile-field--full" id="study-plan" data-testid="study-plan-setting">
            <div className="profile-field-row">
                <div>
                    <label className="field-label">
                        <CalendarClock size={14} className="field-icon" />
                        {t('studyPlan.settings_title')}
                    </label>
                    <p className="text-muted field-helper" data-testid="study-plan-setting-sentence">
                        {plan
                            ? formatPlanSentence(plan, (k, o) => String(t(k, o as never)), i18n.language)
                            : t('studyPlan.settings_desc')}
                    </p>
                </div>
                <Button variant="secondary" onClick={() => setOpen(true)} data-testid="study-plan-setting-edit">
                    {plan ? t('studyPlan.edit_plan') : t('studyPlan.make_plan')}
                </Button>
            </div>
            {open && <StudyPlanModal isOpen onClose={() => setOpen(false)} />}
        </div>
    );
}
