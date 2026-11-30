import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQuestionBankSummary, useQuestionHistory } from '../../hooks/useQuestions';
import { READINESS_MIN_ATTEMPTS, summarizeQuestionStats, type GroupAccuracy } from '../../lib/questionStats';
import '../Questions/QuestionBank.css';
import './retention.css';

const RANGES = [30, 90, null] as const;
type Range = typeof RANGES[number];

function GroupList({ title, rows, testId }: { title: string; rows: GroupAccuracy[]; testId: string }) {
    if (rows.length === 0) return null;
    return (
        <div className="qb-results__breakdown" data-testid={testId}>
            <h4>{title}</h4>
            <ul>
                {rows.slice(0, 6).map((r) => (
                    <li key={r.key}>
                        <span className="qb-results__label" title={r.label}>{r.label}</span>
                        <span className="qb-results__track"><span className="qb-results__fill" style={{ width: `${r.accuracy}%` }} /></span>
                        <span className="qb-results__value">{r.accuracy}% · {r.attempts}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * Question-bank performance on Statistics (SEKEL-172): accuracy over time,
 * by system and deck, how much of the bank has been seen, and a readiness
 * hint against a common practice-test target (framed as a target, not a
 * prediction).
 */
export function QuestionBankStatsCard() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [days, setDays] = useState<Range>(30);
    const { data: bank } = useQuestionBankSummary();
    const { data: history } = useQuestionHistory(days);
    const stats = useMemo(
        () => (history && bank ? summarizeQuestionStats(history, { active: bank.active, seen: bank.seen }) : null),
        [history, bank],
    );

    if (!bank || !stats || (bank.active === 0 && stats.attempts === 0)) return null;

    const r = stats.readiness;
    const maxAttempts = Math.max(1, ...stats.byDay.map((d) => d.attempts));

    return (
        <div className="analytics-chart calibration-card" data-testid="question-stats-card">
            <div className="calibration__head">
                <h4>{t('questions.stats_title')}</h4>
                <div className="calibration__ranges" role="group" aria-label={t('questions.stats_range')}>
                    {RANGES.map((rg) => (
                        <button
                            key={String(rg)}
                            type="button"
                            className={`calibration__range${days === rg ? ' is-active' : ''}`}
                            aria-pressed={days === rg}
                            onClick={() => setDays(rg)}
                        >
                            {rg === null ? t('stats.date_range_all') : t('confidence.stats_days', { count: rg })}
                        </button>
                    ))}
                </div>
            </div>
            <p className="chart-desc text-muted">{t('questions.stats_desc')}</p>

            <div className="qb-stats__grid">
                <div className="qb-stat" data-testid="qstats-accuracy">
                    <span className="qb-stat__value">{stats.accuracy === null ? '--' : `${stats.accuracy}%`}</span>
                    <span className="qb-stat__label">{t('questions.stats_accuracy', { count: stats.attempts })}</span>
                </div>
                <div className="qb-stat" data-testid="qstats-seen">
                    <span className="qb-stat__value">{stats.seenPct === null ? '--' : `${stats.seenPct}%`}</span>
                    <span className="qb-stat__label">{t('questions.stats_seen', { seen: bank.seen, total: bank.active })}</span>
                </div>
            </div>

            {stats.byDay.length > 0 && (
                <div className="qb-stats__trend-wrap" aria-label={t('questions.stats_trend')} role="img" data-testid="qstats-trend">
                    <div className="qb-stats__trend">
                        {stats.byDay.map((d) => (
                            <span
                                key={d.date}
                                className="qb-stats__bar"
                                style={{ height: `${Math.max(6, d.accuracy)}%`, opacity: 0.45 + 0.55 * (d.attempts / maxAttempts) }}
                                title={t('questions.stats_day_tip', { date: d.date, accuracy: d.accuracy, count: d.attempts })}
                            />
                        ))}
                    </div>
                    <span className="calibration__row-sub">{t('questions.stats_trend')}</span>
                </div>
            )}

            <div className="qb-results__breakdowns">
                <GroupList title={t('questions.by_system')} rows={stats.bySystem} testId="qstats-by-system" />
                <GroupList title={t('questions.by_deck')} rows={stats.byDeck} testId="qstats-by-deck" />
            </div>

            <p className="qb-stats__readiness" data-testid="qstats-readiness">
                {r.level === 'not_enough' ? (
                    <span className="stats-status">{t('questions.readiness_not_enough', { min: READINESS_MIN_ATTEMPTS, count: r.attempts })}</span>
                ) : (
                    <strong className={`stats-status ${r.level === 'at_target' ? 'stats-status--good' : 'stats-status--warn'}`}>
                        {t(r.level === 'at_target' ? 'questions.readiness_at_target' : 'questions.readiness_below_target', {
                            accuracy: r.accuracy, target: r.target, count: r.attempts,
                        })}
                    </strong>
                )}
            </p>
            {stats.attempts === 0 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/questions')}>{t('questions.stats_start')}</button>
            )}
        </div>
    );
}
