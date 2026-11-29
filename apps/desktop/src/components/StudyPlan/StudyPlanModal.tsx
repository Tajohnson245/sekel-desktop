import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal, useToast } from '../UI';
import { useStudyPlan } from '../../hooks/useStudyPlan';
import { validateStudyPlan, type StudyPlan } from '../../lib/studyPlan';
import StudyPlanForm from './StudyPlanForm';

interface StudyPlanModalProps {
    isOpen: boolean;
    onClose: () => void;
}

/** Edit the study plan later (Dashboard "Edit", Settings → Study, the palette). */
export default function StudyPlanModal({ isOpen, onClose }: StudyPlanModalProps) {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const { plan, defaults, remindersOn, save } = useStudyPlan();
    const [draft, setDraft] = useState<StudyPlan>(plan ?? defaults);
    const [remind, setRemind] = useState(true);
    const [saving, setSaving] = useState(false);

    // Start from the saved plan every time the modal opens.
    useEffect(() => {
        if (!isOpen) return;
        setDraft(plan ?? defaults);
        setRemind(plan ? remindersOn : true);
    }, [isOpen]);

    const handleSave = async () => {
        if (validateStudyPlan(draft)) return;
        setSaving(true);
        try {
            await save(draft, { remind });
            showToast(t('studyPlan.saved'), 'success');
            onClose();
        } catch {
            showToast(t('studyPlan.save_error'), 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={t('studyPlan.title')}
            size="md"
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
                    <Button
                        variant="primary"
                        onClick={() => void handleSave()}
                        disabled={saving || validateStudyPlan(draft) !== null}
                        isLoading={saving}
                        data-testid="plan-save"
                    >
                        {t('studyPlan.save')}
                    </Button>
                </>
            }
        >
            <p className="study-plan-intro">{t('studyPlan.intro')}</p>
            <StudyPlanForm value={draft} onChange={setDraft} remind={remind} onRemindChange={setRemind} />
        </Modal>
    );
}
