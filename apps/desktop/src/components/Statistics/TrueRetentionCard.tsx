import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useUiPrefsStore } from '../../stores/uiPrefsStore';
import { useTrueRetention } from '../../hooks/useStatistics';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { retentionStatus, MIN_REVIEWS_FOR_STATUS, type RetentionStatus } from '../../lib/retentionStats';
import './retention.css';

const STATUS_CLASS: Record<RetentionStatus, string> = {
    on_target: 'stats-status stats-status--good',
    above: 'stats-status stats-status--good',
    below: 'stats-status stats-status--warn',
    not_enough_data: 'stats-status',
};

function monthLabel(month: string, locale: string): string {
    const [y, m] = month.split('-').map(Number);
    if (!y || !m) return month;
    return new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'short', year: '2-digit' });
}

/**
 * True retention vs the desired retention (SEKEL-163). Anki tells users to
 * compare the two: below target means more forgetting than planned.
 */
export function TrueRetentionCard() {
    const { t, i18n } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id);
    const target = useUiPrefsStore((s) => s.desiredRetention);
    const { goToProfile } = useAppNavigation();
    const { data } = useTrueRetention(userId);

    if (!data) return null;

    const targetPct = Math.round(target * 100);
    // Months before the first one with reviews are noise; the current month always shows.
    const firstWithData = data.monthly.findIndex((m) => m.total > 0);
    const months = data.monthly.slice(firstWithData < 0 ? data.monthly.length - 1 : firstWithData);
    const status = retentionStatus(data.last30, target);
    const actual = data.last30.rate;

    return (
        <div className="analytics-chart true-retention-card" data-testid="true-retention-card">
            <h4>{t('stats.true_vs_target_title')}</h4>
            <p className="chart-desc text-muted">{t('stats.true_vs_target_desc')}</p>

            <div className="true-retention__figures">
                <div className="true-retention__figure">
                    <span className="true-retention__value">{actual === null ? '--' : `${actual}%`}</span>
                    <span className="true-retention__label">{t('stats.true_retention_30d')}</span>
                </div>
                <div className="true-retention__figure">
                    <span className="true-retention__value true-retention__value--target">{targetPct}%</span>
                    <span className="true-retention__label">{t('stats.desired_retention_label')}</span>
                </div>
            </div>

            <p className="true-retention__status" data-testid="true-retention-status">
                <strong className={STATUS_CLASS[status]}>
                    {status === 'not_enough_data'
                        ? t('stats.status_not_enough', { min: MIN_REVIEWS_FOR_STATUS, count: data.last30.total })
                        : t(`stats.status_${status}`, { actual, target: targetPct })}
                </strong>
                {status === 'below' && <> {t('stats.status_below_hint')}</>}
                {status === 'above' && <> {t('stats.status_above_hint')}</>}
            </p>

            <table className="true-retention__months">
                <thead>
                    <tr>
                        <th>{t('stats.month')}</th>
                        <th>{t('stats.retention_rate')}</th>
                        <th>{t('stats.reviews_counted')}</th>
                    </tr>
                </thead>
                <tbody>
                    {months.slice().reverse().map((m) => (
                        <tr key={m.month}>
                            <td>{monthLabel(m.month, i18n.language || 'en')}</td>
                            <td className={m.rate !== null && m.rate < targetPct - 2 ? 'true-retention__below' : undefined}>
                                {m.rate === null ? '--' : `${m.rate}%`}
                            </td>
                            <td>{m.total.toLocaleString()}</td>
                        </tr>
                    ))}
                </tbody>
            </table>

            <button type="button" className="btn btn-ghost btn-sm true-retention__change" onClick={() => goToProfile('study')}>
                {t('stats.change_target')}
            </button>
        </div>
    );
}
