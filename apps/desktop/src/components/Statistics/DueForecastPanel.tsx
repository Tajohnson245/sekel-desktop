import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DueForecastChart } from '@sekel/components';
import { useAuthStore } from '../../stores/authStore';
import { useProfileStore } from '../../stores/profileStore';
import { useDueForecast } from '../../hooks/useStatistics';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useActivePlan, useEffectivePlan } from '../../hooks/usePlan';
import { isExamDateSet } from '../../lib/queries';
import { daysUntilExamLocal } from '../../lib/planMath';
import { projectExamCoverage } from '../../lib/dueForecast';
import './retention.css';

/**
 * 30-day due forecast that includes the overdue backlog (SEKEL-163), plus —
 * when an exam date is set — whether every card will have been seen once
 * before it. With an active plan the plan's own live coverage math is used;
 * otherwise the unseen pool is divided by the current new-card pace.
 */
export function DueForecastPanel({ compact = false }: { compact?: boolean }) {
    const { t } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id);
    const profile = useProfileStore((s) => s.profile);
    const { data: forecast } = useDueForecast(userId, 30);
    const { data: examProfile } = useExamProfile();
    const { data: activePlan } = useActivePlan();
    const effective = useEffectivePlan();

    if (!forecast) return null;

    const examDate = isExamDateSet(examProfile?.exam_date) ? examProfile?.exam_date ?? null : null;
    let footer: ReactNode = null;
    if (examDate) {
        const daysLeft = daysUntilExamLocal(examDate);
        if (daysLeft > 0) {
            const view = activePlan?.liveView ?? null;
            const newPerDay = effective.effectiveNewPerDay ?? profile?.daily_new_limit ?? 20;
            let coveragePct: number;
            let seen: number;
            let unseen: number;
            if (view) {
                coveragePct = Math.min(100, Math.round(view.projectedCoverage * 100));
                seen = view.projectedCoverageCount;
                unseen = view.unseenTotal;
            } else {
                const projection = projectExamCoverage({ unseen: forecast.unseen, newPerDay, daysLeft });
                coveragePct = projection.coveragePct;
                unseen = forecast.unseen;
                seen = Math.round((unseen * coveragePct) / 100);
            }
            const onTrack = coveragePct >= 100;
            footer = (
                <p className="due-forecast__coverage" data-testid="exam-coverage">
                    <strong className={onTrack ? 'stats-status stats-status--good' : 'stats-status stats-status--warn'}>
                        {onTrack ? t('stats.coverage_yes') : t('stats.coverage_no')}
                    </strong>{' '}
                    {onTrack
                        ? t('stats.coverage_on_track', { days: daysLeft })
                        : t('stats.coverage_projection', {
                            pct: coveragePct,
                            seen: seen.toLocaleString(),
                            unseen: unseen.toLocaleString(),
                            days: daysLeft,
                        })}
                    {!view && <> {t('stats.coverage_pace', { n: newPerDay })}</>}
                </p>
            );
        }
    }

    return <DueForecastChart data={forecast.days} compact={compact} examDate={examDate} footer={footer} />;
}
