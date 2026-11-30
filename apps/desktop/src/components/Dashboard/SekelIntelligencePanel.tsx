import { Sparkles, Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { IntelligenceSummary } from '../../hooks/useSekelIntelligence';
import './SekelIntelligencePanel.css';

interface Props {
    intelligence: IntelligenceSummary;
    onStartFocused: () => void;
    onHide: () => void;
    onGoToProfile: () => void;
    onGoToDecks: () => void;
}

function accuracyColor(accuracy: number): string {
    if (accuracy < 0.70) return 'var(--danger)';
    if (accuracy < 0.85) return 'var(--warning)';
    return 'var(--teal)';
}

function pct(n: number): string {
    return `${Math.round(n * 100)}%`;
}

function weightLabel(min: number, max: number): string {
    return `${Math.round(min)}–${Math.round(max)}%`;
}

export default function SekelIntelligencePanel({ intelligence, onStartFocused, onHide, onGoToProfile, onGoToDecks }: Props) {
    const { t } = useTranslation();
    const { daysUntilExam, examLabel, systemBreakdown,
            prioritizedCardCount, hasClassifications } = intelligence;

    // ── No exam profile set ──────────────────────────────────────────
    if (daysUntilExam === null && !examLabel) {
        return (
            <div className="intel-panel intel-panel--setup">
                <div className="intel-setup-content">
                    <div className="intel-setup-left">
                        <div className="intel-setup-eyebrow">
                            <Sparkles size={13} className="intel-icon--teal" />
                            <span>SEKEL Intelligence</span>
                        </div>
                        <h3 className="intel-setup-title">{t('intel.setup_title')}</h3>
                        <p className="intel-setup-desc">
                            {t('intel.setup_desc')}
                        </p>
                        <button className="intel-setup-cta" onClick={onGoToProfile}>
                            {t('intel.set_exam_date')} →
                        </button>
                    </div>
                    <ul className="intel-setup-features">
                        <li className="intel-setup-feature">
                            <span className="intel-setup-feature__dot" />
                            {t('intel.feature_weak_systems')}
                        </li>
                        <li className="intel-setup-feature">
                            <span className="intel-setup-feature__dot" />
                            {t('intel.feature_blueprint_weights')}
                        </li>
                        <li className="intel-setup-feature">
                            <span className="intel-setup-feature__dot" />
                            {t('intel.feature_focused_sessions')}
                        </li>
                    </ul>
                </div>
            </div>
        );
    }

    // ── Cards not classified yet ─────────────────────────────────────
    if (!hasClassifications) {
        return (
            <div className="intel-panel intel-panel--setup">
                <div className="intel-setup-content">
                    <div className="intel-setup-left">
                        <div className="intel-setup-eyebrow">
                            <Sparkles size={13} className="intel-icon--teal" />
                            <span>SEKEL Intelligence</span>
                        </div>
                        <h3 className="intel-setup-title">{t('intel.classify_title')}</h3>
                        <p className="intel-setup-desc">
                            {t('intel.classify_desc')}
                        </p>
                        <button className="intel-setup-cta" onClick={onGoToDecks}>
                            {t('intel.classify_cta')} →
                        </button>
                    </div>
                    <ul className="intel-setup-features">
                        <li className="intel-setup-feature">
                            <span className="intel-setup-feature__dot" />
                            {t('intel.feature_blueprint_alignment')}
                        </li>
                        <li className="intel-setup-feature">
                            <span className="intel-setup-feature__dot" />
                            {t('intel.feature_weak_systems')}
                        </li>
                        <li className="intel-setup-feature">
                            <span className="intel-setup-feature__dot" />
                            {t('intel.feature_focused_sessions')}
                        </li>
                    </ul>
                </div>
            </div>
        );
    }

    // ── Bucket systems: tested-weak / tested-strong / untested ──────
    type Tested = typeof systemBreakdown[number] & { accuracy: number };
    const datafulSystems = systemBreakdown.filter(s => s.dueCardsCount > 0 || s.totalReviewsInWindow > 0);
    const testedSystems = datafulSystems.filter((s): s is Tested => s.accuracy !== null);
    const untestedSystems = datafulSystems.filter(s => s.accuracy === null);

    const weakSystems = testedSystems
        .filter(s => s.accuracy < 0.80)
        .sort((a, b) => {
            const scoreA = (1 - a.accuracy) * ((a.blueprintWeightMin + a.blueprintWeightMax) / 2);
            const scoreB = (1 - b.accuracy) * ((b.blueprintWeightMin + b.blueprintWeightMax) / 2);
            return scoreB - scoreA;
        });

    const strongSystems = testedSystems.filter(s => s.accuracy >= 0.80);
    // "On track" only when there are tested systems and none of them are weak.
    // If everything is untested, show the awaiting-data state instead.
    const allOnTrack = weakSystems.length === 0 && testedSystems.length > 0;
    const allUntested = testedSystems.length === 0 && untestedSystems.length > 0;
    const displaySystems: Tested[] = allOnTrack ? testedSystems : weakSystems;

    return (
        <div className="intel-panel">
            {/* Header */}
            <div className="intel-panel__header">
                <div className="intel-panel__title-row">
                    <Sparkles size={14} className="intel-icon--teal" />
                    <span className="intel-panel__title">SEKEL Intelligence</span>
                </div>
                <div className="intel-panel__header-right">
                    {(daysUntilExam !== null || examLabel) && (
                        <span className="intel-panel__exam-chip">
                            {examLabel}
                            {daysUntilExam === null ? ''
                                : daysUntilExam > 0 ? ` · ${t('intel.days_short', { count: daysUntilExam })}`
                                : daysUntilExam === 0 ? ` · ${t('intel.exam_today')}` : ` · ${t('intel.exam_passed')}`}
                        </span>
                    )}
                    <button
                        className="intel-panel__hide-btn"
                        onClick={onHide}
                        title={t('intel.hide')}
                    >
                        <EyeOff size={14} />
                    </button>
                </div>
            </div>

            {/* Section label */}
            {allUntested ? (
                <div className="intel-section-label intel-section-label--neutral">
                    {t('intel.awaiting_data')}
                </div>
            ) : allOnTrack ? (
                <div className="intel-section-label intel-section-label--success">
                    ✓ {t('intel.all_on_track')}
                </div>
            ) : (
                <div className="intel-section-label intel-section-label--warn">
                    {t('intel.systems_need_attention', { count: weakSystems.length })}
                </div>
            )}

            {/* System bars (tested systems only) */}
            {displaySystems.length > 0 && (
                <div className="intel-systems">
                    {displaySystems.map(s => (
                        <div key={s.systemKey} className="intel-system-row">
                            <span className="intel-system-row__label">{s.label}</span>
                            <div className="intel-system-row__bar-wrap">
                                <div
                                    className="intel-system-row__bar"
                                    style={{
                                        width: pct(s.accuracy),
                                        background: accuracyColor(s.accuracy),
                                    }}
                                />
                            </div>
                            <span
                                className="intel-system-row__pct"
                                style={{ color: accuracyColor(s.accuracy) }}
                            >
                                {pct(s.accuracy)}
                            </span>
                            <span className="intel-system-row__meta">
                                {t('intel.blueprint_range', { range: weightLabel(s.blueprintWeightMin, s.blueprintWeightMax) })}
                                {' · '}{s.dueCardsCount > 0 ? t('intel.due_count', { count: s.dueCardsCount }) : t('intel.no_cards_due')}
                            </span>
                        </div>
                    ))}
                </div>
            )}

            {/* Untested systems — always shown below tested rows; bar fills as
                reviews accumulate toward the minimum signal threshold */}
            {untestedSystems.length > 0 && (
                <div className="intel-systems intel-systems--untested">
                    <div className="intel-untested-hint">
                        {t('intel.accuracy_unlocks', { count: untestedSystems[0].minReviewsForSignal })}
                    </div>
                    {untestedSystems.map(s => {
                        const progress = Math.min(1, s.totalReviewsInWindow / s.minReviewsForSignal);
                        return (
                            <div key={s.systemKey} className="intel-system-row intel-system-row--untested">
                                <span className="intel-system-row__label">{s.label}</span>
                                <div className="intel-system-row__bar-wrap">
                                    <div
                                        className="intel-system-row__bar intel-system-row__bar--untested"
                                        style={{ width: `${Math.round(progress * 100)}%` }}
                                    />
                                </div>
                                <span className="intel-system-row__pct intel-system-row__pct--untested">
                                    {s.totalReviewsInWindow}/{s.minReviewsForSignal}
                                </span>
                                <span className="intel-system-row__meta">
                                    {s.totalReviewsInWindow === 0 ? t('intel.no_reviews_yet') : t('intel.reviews_to_unlock')}
                                    {s.dueCardsCount > 0 ? ` · ${t('intel.due_count', { count: s.dueCardsCount })}` : ''}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* On Track compact row — only when weak systems exist */}
            {!allOnTrack && strongSystems.length > 0 && (
                <div className="intel-on-track-row">
                    <span className="intel-on-track-row__check">✓ {t('intel.on_track')}</span>
                    {strongSystems.map((s, i) => (
                        <span key={s.systemKey} className="intel-on-track-row__item">
                            {i > 0 && '·'} {s.label} <span className="intel-on-track-row__item--pct">{pct(s.accuracy)}</span>
                        </span>
                    ))}
                </div>
            )}

            {/* CTA */}
            <button
                className="intel-panel__cta"
                onClick={onStartFocused}
                disabled={prioritizedCardCount === 0 && !allOnTrack && !allUntested}
            >
                {allOnTrack || allUntested
                    ? t('intel.start_review')
                    : `${t('intel.start_focused', { count: prioritizedCardCount })} →`}
            </button>
        </div>
    );
}

// Collapsed bar shown when intelligence is toggled off
export function IntelligenceHiddenBar({ onShow }: { onShow: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="intel-hidden-bar">
            <Sparkles size={13} className="intel-icon--teal" />
            <span>{t('intel.hidden')}</span>
            <button className="intel-panel__cta-link" onClick={onShow}>
                <Eye size={13} /> {t('intel.show')}
            </button>
        </div>
    );
}
