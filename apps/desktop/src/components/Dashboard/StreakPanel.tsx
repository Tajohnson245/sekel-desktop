import { Flame, Snowflake, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { addDaysToDateKey } from '../../lib/localDate';
import type { StreakResult, WeekDayStatus } from '../../lib/streak';
import { MAX_FREEZES, EARN_EVERY } from '../../lib/streak';
import './StreakPanel.css';

interface Props {
    streak: StreakResult;
    /** Local 'YYYY-MM-DD' for today. */
    today: string;
    /** Gap (days since last study) at which we greet with "welcome back" instead of "start a new streak". */
    welcomeBackAfterDays?: number;
    onStartStudy: () => void;
    onCatchUp: () => void;
}

function weekdayLabel(date: string, lng: string): string {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(lng, { weekday: 'narrow' });
}

/**
 * Forgiving streak (lib/streak): current streak, a Monday→Sunday week strip
 * framed as a weekly goal, and streak-freeze status. A broken streak is never
 * shown — the user gets "start a new streak" / "welcome back" instead.
 */
export default function StreakPanel({ streak, today, welcomeBackAfterDays = 3, onStartStudy, onCatchUp }: Props) {
    const { t, i18n } = useTranslation();
    const yesterday = addDaysToDateKey(today, -1);
    const freezeSavedYesterday = streak.freezesUsedDates.includes(yesterday);
    const lastFreeze = streak.freezesUsedDates[streak.freezesUsedDates.length - 1] ?? null;

    let headline: string;
    let detail: string | null = null;
    let cta: { label: string; onClick: () => void } | null = null;
    switch (streak.status) {
        case 'done_today':
            headline = t('dashboard.streak.days', { count: streak.current });
            detail = t('dashboard.streak.done_today');
            break;
        case 'pending':
            headline = t('dashboard.streak.days', { count: streak.current });
            detail = t('dashboard.streak.keep_going');
            cta = { label: t('dashboard.streak.cta_start'), onClick: onStartStudy };
            break;
        case 'restart':
            if ((streak.daysSinceLastStudy ?? 0) >= welcomeBackAfterDays) {
                headline = t('dashboard.streak.welcome_back');
                cta = { label: t('dashboard.streak.cta_catch_up'), onClick: onCatchUp };
            } else {
                headline = t('dashboard.streak.start_new');
                cta = { label: t('dashboard.streak.cta_start'), onClick: onStartStudy };
            }
            break;
        default:
            headline = t('dashboard.streak.start_first');
            cta = { label: t('dashboard.streak.cta_start'), onClick: onStartStudy };
    }

    const statusLabel: Record<WeekDayStatus, string> = {
        studied: t('dashboard.streak.day_studied'),
        frozen: t('dashboard.streak.day_frozen'),
        missed: t('dashboard.streak.day_missed'),
        today: t('dashboard.streak.day_today'),
        future: t('dashboard.streak.day_upcoming'),
    };

    const hasStreak = streak.status === 'done_today' || streak.status === 'pending';

    return (
        <div className="db-streak" data-testid="streak-panel" data-streak-status={streak.status}>
            <div className="db-streak__main">
                <Flame size={20} className={`db-streak__flame ${hasStreak ? 'is-lit' : ''}`} aria-hidden />
                <div className="db-streak__text">
                    <span className="db-streak__headline">{headline}</span>
                    {detail && <span className="db-streak__detail">{detail}</span>}
                    {cta && (
                        <button className="db-streak__cta" onClick={cta.onClick} data-testid="streak-cta">
                            {cta.label}
                        </button>
                    )}
                </div>
            </div>

            <div className="db-streak__week">
                <ol className="db-streak__dots" aria-label={t('dashboard.streak.week_label')}>
                    {streak.weekDays.map((d) => (
                        <li
                            key={d.date}
                            className={`db-streak__day db-streak__day--${d.status}`}
                            title={`${d.date} · ${statusLabel[d.status]}`}
                        >
                            <span className="db-streak__dot" aria-label={statusLabel[d.status]}>
                                {d.status === 'studied' && <Check size={12} strokeWidth={3} />}
                                {d.status === 'frozen' && <Snowflake size={12} />}
                            </span>
                            <span className="db-streak__dow">{weekdayLabel(d.date, i18n.language)}</span>
                        </li>
                    ))}
                </ol>
                <span className="db-streak__week-count" data-testid="streak-week-count">
                    {t('dashboard.streak.week_progress', { count: streak.weekStudiedCount })}
                </span>
            </div>

            <div
                className="db-streak__freezes"
                title={t('dashboard.streak.freeze_tooltip', { every: EARN_EVERY, max: MAX_FREEZES })}
            >
                <span className={`db-streak__freeze-count ${streak.freezesAvailable === 0 ? 'is-empty' : ''}`}>
                    <Snowflake size={14} aria-hidden />
                    {streak.freezesAvailable > 0
                        ? t('dashboard.streak.freezes_ready', { count: streak.freezesAvailable })
                        : t('dashboard.streak.freezes_none', { every: EARN_EVERY })}
                </span>
                {hasStreak && freezeSavedYesterday && (
                    <span className="db-streak__freeze-note" data-testid="freeze-saved">
                        {t('dashboard.streak.freeze_saved_yesterday')}
                    </span>
                )}
                {hasStreak && !freezeSavedYesterday && lastFreeze && (
                    <span className="db-streak__freeze-note" data-testid="freeze-saved">
                        {t('dashboard.streak.freeze_saved_on', {
                            day: (() => {
                                const [y, m, d] = lastFreeze.split('-').map(Number);
                                return new Date(y, m - 1, d).toLocaleDateString(i18n.language, { weekday: 'long', month: 'short', day: 'numeric' });
                            })(),
                        })}
                    </span>
                )}
            </div>
        </div>
    );
}
