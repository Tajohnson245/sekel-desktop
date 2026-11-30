import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { Button } from '@sekel/components';
import { useAuthStore } from '../../../stores/authStore';
import { useUiPrefsStore } from '../../../stores/uiPrefsStore';
import { runFsrsOptimization, useFsrsJobStore, useFsrsStatus } from '../../../hooks/useFsrsPersonalization';
import { improvementPct, MIN_TRAINING_CARDS, type SavedMetrics } from '../../../lib/fsrsPersonalization';
import '../../Statistics/retention.css';

function MetricsTable({ def, mine, holdout }: { def: SavedMetrics; mine: SavedMetrics; holdout: number }) {
    const { t } = useTranslation();
    const fmt = (x: number) => x.toFixed(3);
    const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
    return (
        <div className="fsrs-personalize__metrics" data-testid="fsrs-metrics">
            <div className="text-muted fsrs-personalize__metrics-caption">{t('fsrs_personalize.metrics_caption', { n: holdout })}</div>
            <table>
                <thead>
                    <tr><th />
                        <th>{t('fsrs_personalize.col_default')}</th>
                        <th>{t('fsrs_personalize.col_yours')}</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <th scope="row">{t('fsrs_personalize.metric_log_loss')}</th>
                        <td data-testid="fsrs-metric-ll-default">{fmt(def.log_loss)}</td>
                        <td data-testid="fsrs-metric-ll-yours">{fmt(mine.log_loss)}</td>
                    </tr>
                    <tr>
                        <th scope="row">{t('fsrs_personalize.metric_rmse')}</th>
                        <td>{pct(def.rmse_bins)}</td>
                        <td>{pct(mine.rmse_bins)}</td>
                    </tr>
                </tbody>
            </table>
            <div className="text-muted fsrs-personalize__metrics-caption">{t('fsrs_personalize.metrics_help')}</div>
        </div>
    );
}

/**
 * Settings → Study: "Personalize scheduling" (SEKEL-170). Fits the 21 FSRS-6
 * parameters to the user's own review history, shows defaults vs fitted on
 * the newest reviews, and adopts the fit only when it predicts better.
 */
export function PersonalizeSchedulingSetting() {
    const { t, i18n } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id);
    const saved = useUiPrefsStore((s) => s.personalizedFsrs);
    const reset = useUiPrefsStore((s) => s.setPersonalizedFsrs);
    const { data: status } = useFsrsStatus(userId);
    const job = useFsrsJobStore();

    const lastOutcome = !job.background ? job.outcome : null;
    const percent = job.progress ? Math.round(job.progress.fraction * 100) : 0;
    const date = saved ? new Date(saved.created_at).toLocaleDateString(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    const eligible = !!status?.eligible;

    let result: string | null = null;
    if (lastOutcome?.status === 'adopted') {
        const pct = improvementPct(lastOutcome.defaults, lastOutcome.fitted);
        result = pct > 0 ? t('fsrs_personalize.result_adopted', { pct }) : t('fsrs_personalize.result_adopted_slight');
    } else if (lastOutcome?.status === 'not_better') {
        result = t('fsrs_personalize.result_not_better');
    }

    const metrics = lastOutcome && lastOutcome.status !== 'insufficient'
        ? {
            def: { log_loss: lastOutcome.defaults.logLoss, rmse_bins: lastOutcome.defaults.rmseBins },
            mine: { log_loss: lastOutcome.fitted.logLoss, rmse_bins: lastOutcome.fitted.rmseBins },
            holdout: lastOutcome.fitted.count,
        }
        : saved
            ? { def: saved.metrics.default, mine: saved.metrics.personalized, holdout: saved.metrics.holdout_reviews }
            : null;

    return (
        <div className="profile-field profile-field--full" id="personalize-scheduling" data-testid="personalize-scheduling">
            <label className="field-label">
                <Sparkles size={14} className="field-icon" />
                {t('fsrs_personalize.title')}
            </label>
            <p className="text-muted field-helper">{t('fsrs_personalize.desc')}</p>

            <div className="retention-target__preview fsrs-personalize__status" data-testid="fsrs-status" aria-live="polite">
                {saved ? (
                    <strong>{t('fsrs_personalize.status_personalized', { date, n: saved.review_count.toLocaleString() })}</strong>
                ) : (
                    <strong>{t('fsrs_personalize.status_default')}</strong>
                )}
                {!saved && status && !eligible && (
                    <div className="fsrs-personalize__locked" data-testid="fsrs-locked">
                        {status.reviewsNeeded > 0 && t('fsrs_personalize.locked', { count: status.reviewsNeeded })}
                        {status.cardsNeeded > 0 && (
                            <> {t('fsrs_personalize.locked_cards', { min: MIN_TRAINING_CARDS, n: status.cardCount })}</>
                        )}
                    </div>
                )}
            </div>

            {job.running && (
                <div className="fsrs-personalize__progress" data-testid="fsrs-progress">
                    <div className="progress-bar progress-thin" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                        <div className="progress-fill" style={{ width: `${Math.max(3, percent)}%` }} />
                    </div>
                    <span className="text-muted">{t(`fsrs_personalize.phase_${job.progress?.phase ?? 'preparing'}`)} {percent}%</span>
                </div>
            )}

            {result && <p className="fsrs-personalize__result" data-testid="fsrs-result">{result}</p>}
            {job.error && !job.background && (
                <p className="fsrs-personalize__error" role="alert">{t('fsrs_personalize.error', { message: job.error })}</p>
            )}
            {metrics && <MetricsTable def={metrics.def} mine={metrics.mine} holdout={metrics.holdout} />}

            <div className="fsrs-personalize__actions">
                <Button
                    variant="primary"
                    size="sm"
                    data-testid="fsrs-optimize"
                    disabled={!userId || !eligible || job.running}
                    isLoading={job.running}
                    onClick={() => { if (userId) void runFsrsOptimization(userId); }}
                >
                    {saved ? t('fsrs_personalize.reoptimize') : t('fsrs_personalize.optimize')}
                </Button>
                {saved && (
                    <Button variant="ghost" size="sm" data-testid="fsrs-reset" disabled={job.running} onClick={() => {
                        useFsrsJobStore.setState({ outcome: null, error: null });
                        reset(null);
                    }}>
                        {t('fsrs_personalize.reset')}
                    </Button>
                )}
            </div>
            <p className="text-muted field-helper" style={{ marginTop: '0.5rem' }}>
                {t('fsrs_personalize.future_only')} {t('fsrs_personalize.auto_note')}
            </p>
        </div>
    );
}
