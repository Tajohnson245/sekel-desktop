import './DueForecastChart.css';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    ReferenceLine,
} from 'recharts';

export interface DueForecastDay {
    /** Local 'YYYY-MM-DD'. */
    date: string;
    /** Cards already overdue (only on today's bar). */
    overdue: number;
    /** Cards coming due that day. */
    due: number;
}

interface DueForecastChartProps {
    data: DueForecastDay[];
    /** Smaller chart without the description (Plan page). */
    compact?: boolean;
    /** 'YYYY-MM-DD'; drawn as a marker when it falls inside the window. */
    examDate?: string | null;
    /** Rendered under the chart (e.g. exam coverage line). */
    footer?: ReactNode;
}

function shortDate(date: string, locale: string): string {
    const [y, m, d] = date.split('-').map(Number);
    if (!y || !m || !d) return date;
    return new Date(y, m - 1, d).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/**
 * Backlog-honest due forecast (SEKEL-163): overdue cards are stacked onto
 * today's bar as their own segment instead of being left out.
 */
export function DueForecastChart({ data, compact = false, examDate, footer }: DueForecastChartProps) {
    const { t, i18n } = useTranslation();
    if (data.length === 0) return null;

    const locale = i18n?.language || 'en';
    const todayDate = data[0].date;
    const chartData = data.map((d, i) => ({
        ...d,
        label: i === 0 ? t('stats.forecast_today') : shortDate(d.date, locale),
    }));
    const overdue = data[0].overdue;
    const total = data.reduce((sum, d) => sum + d.overdue + d.due, 0);
    const avg = Math.round(total / data.length);
    const examInWindow = !!examDate && examDate >= todayDate && examDate <= data[data.length - 1].date;
    const examLabel = examInWindow
        ? chartData.find((d) => d.date === examDate)?.label
        : undefined;

    return (
        <div className={`analytics-chart due-forecast${compact ? ' due-forecast--compact' : ''}`} data-testid="due-forecast">
            <h4>{t('stats.forecast_title', { days: data.length })}</h4>
            {!compact && <p className="chart-desc text-muted">{t('stats.forecast_desc')}</p>}
            <div className="due-forecast__summary">
                <span>
                    <strong>{(data[0].overdue + data[0].due).toLocaleString()}</strong> {t('stats.forecast_due_today')}
                </span>
                {overdue > 0 && (
                    <span className="due-forecast__overdue">
                        <strong>{overdue.toLocaleString()}</strong> {t('stats.forecast_overdue')}
                    </span>
                )}
                <span>
                    <strong>≈{avg.toLocaleString()}</strong> {t('stats.forecast_avg_per_day')}
                </span>
            </div>
            <ResponsiveContainer width="100%" height={compact ? 160 : 260}>
                <BarChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: compact ? 0 : 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--stroke)" vertical={false} />
                    <XAxis
                        dataKey="label"
                        stroke="var(--slate)"
                        tick={{ fontSize: 11 }}
                        interval={compact ? 6 : 'preserveStartEnd'}
                        minTickGap={8}
                    />
                    <YAxis stroke="var(--slate)" tick={{ fontSize: 11 }} allowDecimals={false} width={36} />
                    <Tooltip
                        cursor={{ fill: 'var(--panel-2)' }}
                        contentStyle={{ backgroundColor: 'var(--panel-2)', border: '1px solid var(--stroke)', boxShadow: 'var(--shadow-md)' }}
                        labelStyle={{ color: 'var(--mist)' }}
                        formatter={(value: number, name: string) => [value.toLocaleString(), name]}
                    />
                    {examInWindow && examLabel && (
                        <ReferenceLine
                            x={examLabel}
                            stroke="var(--amber)"
                            strokeDasharray="4 3"
                            label={{ value: t('stats.forecast_exam'), position: 'top', fill: 'var(--amber)', fontSize: 11 }}
                        />
                    )}
                    <Bar dataKey="overdue" stackId="due" fill="var(--rose)" name={t('stats.forecast_overdue_series')} />
                    <Bar dataKey="due" stackId="due" fill="var(--teal)" name={t('stats.forecast_due_series')} radius={[3, 3, 0, 0]} />
                </BarChart>
            </ResponsiveContainer>
            {footer && <div className="due-forecast__footer">{footer}</div>}
        </div>
    );
}
