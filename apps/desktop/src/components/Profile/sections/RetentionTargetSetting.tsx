import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Target } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useProfileStore } from '../../../stores/profileStore';
import { useUiPrefsStore } from '../../../stores/uiPrefsStore';
import { useWorkloadPreview } from '../../../hooks/useStatistics';
import { useEffectivePlan } from '../../../hooks/usePlan';
import { useExamProfile } from '../../../hooks/useExamProfile';
import { isExamDateSet } from '../../../lib/queries';
import { daysUntilExamLocal } from '../../../lib/planMath';
import {
    DEFAULT_TARGET_RETENTION,
    MAX_TARGET_RETENTION,
    MIN_TARGET_RETENTION,
    clampTargetRetention,
} from '../../../lib/fsrs';
import { workloadDeltaPct } from '../../../lib/workloadSim';
import '../../Statistics/retention.css';

/** How long the slider must rest before the preview re-simulates and the value saves. */
const DEBOUNCE_MS = 300;
/** Within this many days of the exam, suggest a slightly higher target. */
const EXAM_HINT_DAYS = 30;
const EXAM_HINT_BELOW = 0.92;

function useDebounced<T>(value: T, ms: number): T {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const id = setTimeout(() => setDebounced(value), ms);
        return () => clearTimeout(id);
    }, [value, ms]);
    return debounced;
}

/**
 * Desired retention (SEKEL-163): FSRS's one knob. Higher = fewer forgotten
 * cards, more reviews; the workload climbs steeply above ~90%, which the
 * live preview makes concrete with the user's own cards.
 */
export function RetentionTargetSetting() {
    const { t } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id);
    const profile = useProfileStore((s) => s.profile);
    const saved = useUiPrefsStore((s) => s.desiredRetention);
    const save = useUiPrefsStore((s) => s.setDesiredRetention);
    const effective = useEffectivePlan();
    const { data: examProfile } = useExamProfile();

    const [draft, setDraft] = useState(saved);
    useEffect(() => setDraft(saved), [saved]);
    const settled = useDebounced(draft, DEBOUNCE_MS);

    // Save once the slider rests (not on every pixel of a drag).
    useEffect(() => {
        if (settled !== saved) save(settled);
        // Only reacts to the settled value; saved/save are read fresh each run.
    }, [settled]);

    const newPerDay = effective.effectiveNewPerDay ?? profile?.daily_new_limit ?? 20;
    const retentions = settled === DEFAULT_TARGET_RETENTION ? [settled] : [settled, DEFAULT_TARGET_RETENTION];
    const { data: preview, isFetching } = useWorkloadPreview(userId, retentions, newPerDay);
    const current = preview?.find((r) => r.retention === settled);
    const baseline = preview?.find((r) => r.retention === DEFAULT_TARGET_RETENTION);
    const delta = current && baseline && settled !== DEFAULT_TARGET_RETENTION
        ? workloadDeltaPct(current.totalReviews, baseline.totalReviews)
        : null;

    const pct = Math.round(draft * 100);
    const examDate = isExamDateSet(examProfile?.exam_date) ? examProfile?.exam_date : null;
    const examDays = examDate ? daysUntilExamLocal(examDate) : null;
    const showExamHint = examDays !== null && examDays > 0 && examDays <= EXAM_HINT_DAYS && draft < EXAM_HINT_BELOW;

    return (
        <div className="profile-field profile-field--full" id="desired-retention" data-testid="desired-retention">
            <label className="field-label" htmlFor="desired-retention-slider">
                <Target size={14} className="field-icon" />
                {t('retention.setting_title')}
            </label>
            <p className="text-muted field-helper">{t('retention.setting_desc')}</p>

            <div className="retention-target__row">
                <input
                    id="desired-retention-slider"
                    data-testid="desired-retention-slider"
                    className="retention-target__slider"
                    type="range"
                    min={MIN_TARGET_RETENTION}
                    max={MAX_TARGET_RETENTION}
                    step={0.01}
                    value={draft}
                    onChange={(e) => setDraft(clampTargetRetention(Number(e.target.value)))}
                    aria-valuetext={`${pct}%`}
                />
                <span className="retention-target__value" data-testid="desired-retention-value">{pct}%</span>
                {draft !== DEFAULT_TARGET_RETENTION && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(DEFAULT_TARGET_RETENTION)}>
                        {t('retention.reset')}
                    </button>
                )}
            </div>
            <div className="retention-target__scale" aria-hidden="true">
                <span>{Math.round(MIN_TARGET_RETENTION * 100)}%</span>
                <span
                    className="retention-target__scale-mark"
                    style={{ left: `${((DEFAULT_TARGET_RETENTION - MIN_TARGET_RETENTION) / (MAX_TARGET_RETENTION - MIN_TARGET_RETENTION)) * 100}%` }}
                >
                    {t('retention.recommended', { pct: Math.round(DEFAULT_TARGET_RETENTION * 100) })}
                </span>
                <span>{Math.round(MAX_TARGET_RETENTION * 100)}%</span>
            </div>

            <div className="retention-target__preview" data-testid="workload-preview" aria-live="polite" aria-busy={isFetching}>
                {current ? (
                    <>
                        <strong>{t('retention.preview_per_day', { n: current.perDay.toLocaleString(), days: current.days })}</strong>
                        {delta !== null && delta !== 0 && (
                            <span className={delta > 0 ? 'retention-target__delta--up' : 'retention-target__delta--down'}>
                                {' · '}
                                {t(delta > 0 ? 'retention.delta_more' : 'retention.delta_fewer', {
                                    pct: Math.abs(delta),
                                    base: Math.round(DEFAULT_TARGET_RETENTION * 100),
                                })}
                            </span>
                        )}
                        <div className="text-muted" style={{ fontSize: '12px', marginTop: 4 }}>
                            {t('retention.preview_basis', { n: newPerDay })}
                        </div>
                    </>
                ) : (
                    <span>{t('retention.preview_loading')}</span>
                )}
            </div>

            <p className="text-muted field-helper" style={{ marginTop: '0.5rem' }}>
                {t('retention.tradeoff')} {t('retention.future_only')}
            </p>
            {showExamHint && (
                <p className="retention-target__hint" data-testid="retention-exam-hint">
                    {t('retention.exam_hint', { days: examDays })}
                </p>
            )}
        </div>
    );
}
