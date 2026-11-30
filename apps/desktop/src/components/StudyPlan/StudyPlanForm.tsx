import { useTranslation } from 'react-i18next';
import { CalendarClock } from 'lucide-react';
import {
    CUE_KEYS,
    MAX_CUSTOM_CUE_LENGTH,
    MINUTE_OPTIONS,
    formatPlanSentence,
    validateStudyPlan,
    type StudyPlan,
} from '../../lib/studyPlan';
import './StudyPlan.css';

interface StudyPlanFormProps {
    value: StudyPlan;
    onChange: (next: StudyPlan) => void;
    remind: boolean;
    onRemindChange: (next: boolean) => void;
}

/**
 * "When and where will you study?" (SEKEL-166): a daily time, an optional
 * place / routine cue, a session length, and the if-then sentence they make.
 * Controlled; the exam onboarding step and the Edit study plan modal share it.
 */
export default function StudyPlanForm({ value, onChange, remind, onRemindChange }: StudyPlanFormProps) {
    const { t, i18n } = useTranslation();
    const error = validateStudyPlan(value);
    const set = (patch: Partial<StudyPlan>) => onChange({ ...value, ...patch });

    return (
        <div className="study-plan-form" data-testid="study-plan-form">
            <div className="study-plan-field">
                <label className="study-plan-label" htmlFor="study-plan-time">{t('studyPlan.time_label')}</label>
                <input
                    id="study-plan-time"
                    data-testid="plan-time"
                    type="time"
                    className="field-input study-plan-time"
                    value={value.time}
                    onChange={(e) => set({ time: e.target.value })}
                    aria-invalid={error === 'time'}
                />
            </div>

            <div className="study-plan-field">
                <span className="study-plan-label" id="study-plan-cue-label">{t('studyPlan.cue_label')}</span>
                <div className="study-plan-chips" role="group" aria-labelledby="study-plan-cue-label">
                    {CUE_KEYS.map((key) => {
                        const active = value.cue === key && !value.cueText;
                        return (
                            <button
                                key={key}
                                type="button"
                                className={`filter-chip ${active ? 'is-active' : ''}`}
                                aria-pressed={active}
                                data-testid={`plan-cue-${key}`}
                                onClick={() => set({ cue: active ? null : key, cueText: null })}
                            >
                                {t(`studyPlan.cue.${key}`)}
                            </button>
                        );
                    })}
                </div>
                <input
                    type="text"
                    className="field-input study-plan-custom"
                    data-testid="plan-cue-custom"
                    placeholder={t('studyPlan.cue_custom_placeholder')}
                    aria-label={t('studyPlan.cue_custom_placeholder')}
                    maxLength={MAX_CUSTOM_CUE_LENGTH + 20}
                    value={value.cueText ?? ''}
                    onChange={(e) => set({ cueText: e.target.value || null, cue: e.target.value ? null : value.cue })}
                    aria-invalid={error === 'cue_too_long'}
                />
            </div>

            <div className="study-plan-field">
                <span className="study-plan-label" id="study-plan-minutes-label">{t('studyPlan.minutes_label')}</span>
                <div className="study-plan-segments" role="radiogroup" aria-labelledby="study-plan-minutes-label">
                    {MINUTE_OPTIONS.map((m) => (
                        <button
                            key={m}
                            type="button"
                            role="radio"
                            aria-checked={value.minutes === m}
                            data-testid={`plan-minutes-${m}`}
                            className={`study-plan-segment ${value.minutes === m ? 'is-active' : ''}`}
                            onClick={() => set({ minutes: m })}
                        >
                            {m >= 45 ? t('studyPlan.minutes_long_option') : t('studyPlan.minutes_option', { count: m })}
                        </button>
                    ))}
                </div>
            </div>

            <label className="study-plan-remind">
                <input
                    type="checkbox"
                    data-testid="plan-remind"
                    checked={remind}
                    onChange={(e) => onRemindChange(e.target.checked)}
                />
                {t('studyPlan.remind_label')}
            </label>

            <div className={`study-plan-preview ${error ? 'is-invalid' : ''}`} aria-live="polite">
                <CalendarClock size={18} aria-hidden className="study-plan-preview__icon" />
                {error ? (
                    <span data-testid="plan-error">{t(`studyPlan.error_${error}`, { max: MAX_CUSTOM_CUE_LENGTH })}</span>
                ) : (
                    <span data-testid="plan-sentence">{formatPlanSentence(value, (k, o) => String(t(k, o as never)), i18n.language)}</span>
                )}
            </div>
        </div>
    );
}
