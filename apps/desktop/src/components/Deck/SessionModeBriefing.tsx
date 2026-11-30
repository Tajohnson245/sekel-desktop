import { useState } from 'react';
import { X } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import { computeTier, daysUntilNextShift } from '../Study/UrgencyChip';
import { isExamDateSet } from '../../lib/queries';
import { daysUntilExamLocal } from '../../lib/planMath';
import type { UserExamProfile } from '../../hooks/useExamProfile';
import { setUiValue, writeLocal } from '../../lib/uiState';
import './SessionModeBriefing.css';

interface Props {
    deckName: string;
    dueCount: number;
    examProfile: UserExamProfile | null | undefined;
    onDismiss: () => void;
    onBegin: () => void;
}

export function getTierKey(examProfile: UserExamProfile | null | undefined): string {
    if (!examProfile || !isExamDateSet(examProfile.exam_date)) return 'standard';
    if (examProfile.session_mode === 'mixed') return 'mixed';
    if (examProfile.session_mode === 'triage') return 'triage';
    const days = daysUntilExamLocal(examProfile.exam_date);
    if (days < 7)    return 'final_sprint';
    if (days < 30)   return 'intensive';
    if (days < 90)   return 'focused';
    if (days <= 180) return 'active';
    return 'standard';
}

/**
 * Per-tier copy (keys under `briefing.*`). `name` is the mode's display name,
 * `multiplier` the scheduling intensity shown after it, `body` the explanation.
 */
const MODE_DESCRIPTIONS: Record<string, { name: string; multiplier: string | null; body: string; color: string }> = {
    standard:     { name: 'standard',     multiplier: null,  color: 'var(--success, var(--teal))', body: 'standard' },
    active:       { name: 'active',       multiplier: '1.2', color: 'var(--warning, var(--amber))', body: 'active' },
    focused:      { name: 'focused',      multiplier: '1.5', color: 'var(--warning, var(--amber))', body: 'focused' },
    intensive:    { name: 'intensive',    multiplier: '2.0', color: 'var(--danger, var(--rose))', body: 'intensive' },
    final_sprint: { name: 'final_sprint', multiplier: '2.5', color: 'var(--danger, var(--rose))', body: 'final_sprint' },
    mixed:        { name: 'standard',     multiplier: null,  color: 'var(--success, var(--teal))', body: 'mixed' },
    triage:       { name: 'final_sprint', multiplier: '2.5', color: 'var(--danger, var(--rose))', body: 'triage' },
};

export default function SessionModeBriefing({ deckName, dueCount, examProfile, onDismiss, onBegin }: Props) {
    const { t } = useTranslation();
    const [dontShowAgain, setDontShowAgain] = useState(false);

    const tierKey = getTierKey(examProfile);
    const mode = MODE_DESCRIPTIONS[tierKey] ?? MODE_DESCRIPTIONS.standard;
    const modeName = t(`briefing.name_${mode.name}`);
    const headline = mode.multiplier ? `${modeName} · ${mode.multiplier}×` : modeName;

    // Compute shift info for auto mode
    let shiftLine: string | null = null;
    if (examProfile && isExamDateSet(examProfile.exam_date) &&
        examProfile.session_mode !== 'mixed' && examProfile.session_mode !== 'triage') {
        const days = daysUntilExamLocal(examProfile.exam_date);
        const tier = computeTier(days);
        const shift = daysUntilNextShift(days);
        if (shift !== null) {
            const nextTierDays = days - shift;
            const nextTier = computeTier(nextTierDays);
            const nextLabel = t(nextTier.labelKey);
            shiftLine = t('briefing.next_shift', { tier: nextLabel, count: shift });
        } else {
            void tier; // suppress unused warning
        }
    }

    function handleBegin() {
        if (dontShowAgain) {
            // Follows the user to their other computers (ui_state.briefings_seen).
            writeLocal(`sekel_briefing_v1_${tierKey}`, '1');
            setUiValue('briefings_seen', tierKey, true);
        }
        onBegin();
    }

    return (
        <div className="session-briefing-overlay" onClick={onDismiss}>
            <div className="session-briefing-modal" onClick={e => e.stopPropagation()}>
                <div className="session-briefing__header">
                    <span className="session-briefing__headline" style={{ color: mode.color }}>
                        {headline}
                    </span>
                    <button className="session-briefing__close" onClick={onDismiss}>
                        <X size={16} />
                    </button>
                </div>

                <p className="session-briefing__body">{t(`briefing.body_${mode.body}`)}</p>

                {/* Mixed review interleaves topics — explain why it feels harder
                    (desirable difficulty) so the struggle isn't read as failure. */}
                {tierKey === 'mixed' && (
                    <p className="session-briefing__shift" data-testid="briefing-desirable-difficulty">
                        {t('study.desirable_difficulty')}
                    </p>
                )}

                {shiftLine && (
                    <p className="session-briefing__shift">{shiftLine}</p>
                )}

                <div className="session-briefing__deck-info">
                    <Trans
                        i18nKey="briefing.review_summary"
                        count={dueCount}
                        values={{ deck: deckName }}
                        components={{ 1: <strong />, 3: <strong /> }}
                    />
                </div>

                <label className="session-briefing__dismiss-label">
                    <input
                        type="checkbox"
                        checked={dontShowAgain}
                        onChange={e => setDontShowAgain(e.target.checked)}
                        className="session-briefing__dismiss-check"
                    />
                    {t('briefing.dont_show_again', { mode: modeName })}
                </label>

                <div className="session-briefing__actions">
                    <button className="session-briefing__cancel" onClick={onDismiss}>
                        {t('common.cancel')}
                    </button>
                    <button className="session-briefing__begin" onClick={handleBegin}>
                        {t('briefing.begin')} →
                    </button>
                </div>
            </div>
        </div>
    );
}
