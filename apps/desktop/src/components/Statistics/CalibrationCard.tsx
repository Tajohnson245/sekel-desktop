import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useConfidenceCalibration } from '../../hooks/useStatistics';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { MIN_TAGGED_FOR_CALIBRATION, type CalibrationBucket, type CalibrationVerdict } from '../../lib/confidence';
import './retention.css';

const RANGES = [30, 90] as const;
type Range = typeof RANGES[number];

const VERDICT_CLASS: Record<CalibrationVerdict, string> = {
    well_calibrated: 'stats-status stats-status--good',
    underconfident: 'stats-status stats-status--good',
    somewhat_overconfident: 'stats-status stats-status--warn',
    overconfident: 'stats-status stats-status--warn',
    not_enough_data: 'stats-status',
};

function Meter({ label, bucket, testId, variant }: { label: string; bucket: CalibrationBucket; testId: string; variant: 'sure' | 'unsure' }) {
    const { t } = useTranslation();
    const rate = bucket.rate;
    return (
        <div className="calibration__row" data-testid={testId}>
            <div className="calibration__row-head">
                <span className="calibration__row-label">{label}</span>
                <span className="calibration__row-value">{rate === null ? '--' : `${rate}%`}</span>
            </div>
            <div
                className="calibration__track"
                role="meter"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={rate ?? 0}
                title={t('confidence.stats_bucket_tip', { correct: bucket.correct, total: bucket.total })}
            >
                <span className={`calibration__fill calibration__fill--${variant}`} style={{ width: `${rate ?? 0}%` }} />
            </div>
            <span className="calibration__row-sub">{t('confidence.stats_reviews', { count: bucket.total })}</span>
        </div>
    );
}

/**
 * Confidence calibration (SEKEL-168): % correct when the user said Sure vs
 * Unsure before the reveal, confident misses and a one-line verdict.
 * Judgments of learning are often miscalibrated (fluency illusions); seeing
 * the gap is the feedback that improves self-regulation.
 */
export function CalibrationCard() {
    const { t } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id);
    const { goToProfile } = useAppNavigation();
    const [days, setDays] = useState<Range>(30);
    const { data } = useConfidenceCalibration(userId, days);

    if (!data) return null;

    const enough = data.tagged >= MIN_TAGGED_FOR_CALIBRATION;

    return (
        <div className="analytics-chart calibration-card" data-testid="calibration-card">
            <div className="calibration__head">
                <h4>{t('confidence.stats_title')}</h4>
                <div className="calibration__ranges" role="group" aria-label={t('confidence.stats_range')}>
                    {RANGES.map((r) => (
                        <button
                            key={r}
                            type="button"
                            className={`calibration__range${days === r ? ' is-active' : ''}`}
                            aria-pressed={days === r}
                            onClick={() => setDays(r)}
                        >
                            {t('confidence.stats_days', { count: r })}
                        </button>
                    ))}
                </div>
            </div>
            <p className="chart-desc text-muted">{t('confidence.stats_desc')}</p>

            {!enough ? (
                <div className="calibration__empty" data-testid="calibration-empty">
                    <p>
                        {t('confidence.stats_not_enough', { min: MIN_TAGGED_FOR_CALIBRATION, count: data.tagged })}
                    </p>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => goToProfile('study')}>
                        {t('confidence.stats_open_settings')}
                    </button>
                </div>
            ) : (
                <>
                    <div className="calibration__meters">
                        <Meter label={t('confidence.stats_when_sure')} bucket={data.sure} testId="calibration-sure" variant="sure" />
                        <Meter label={t('confidence.stats_when_unsure')} bucket={data.unsure} testId="calibration-unsure" variant="unsure" />
                    </div>
                    <p className="calibration__misses" data-testid="calibration-misses">
                        <strong>{data.confidentMisses}</strong> {t('confidence.stats_confident_misses', { count: data.confidentMisses })}
                    </p>
                    <p className="true-retention__status" data-testid="calibration-verdict">
                        <strong className={VERDICT_CLASS[data.verdict]}>
                            {t(`confidence.verdict_${data.verdict}`, {
                                sure: data.sure.rate ?? 0,
                                unsure: data.unsure.rate ?? 0,
                            })}
                        </strong>
                    </p>
                </>
            )}
        </div>
    );
}
