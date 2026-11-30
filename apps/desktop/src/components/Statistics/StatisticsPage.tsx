import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3 } from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { useReviewHistory } from '../../hooks/useSessions';
import {
    useTodaySummary,
    useCardCountsByMaturity,
    useRetentionByMaturity,
    useMissedCardStats,
    useMissRateTrend,
} from '../../hooks/useStatistics';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useDecks } from '../../hooks/useDecks';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import {
    TodaySummaryCard,
    CardCountsPieChart,
    RetentionTable,
    ReviewHeatmap,
    MissRateTrendChart,
} from '@sekel/components';
import { Tabs, TabList, Tab, TabPanel, Select, Button } from '../UI';
import { MissedTopicsBreakdown } from './MissedTopicsBreakdown';
import { TrueRetentionCard } from './TrueRetentionCard';
import { DueForecastPanel } from './DueForecastPanel';
import { CalibrationCard } from './CalibrationCard';
import { QuestionBankStatsCard } from './QuestionBankStatsCard';
import type { DateRangeDays } from '../../lib/queries';
import './StatisticsPage.css';

const DATE_RANGE_OPTIONS: { label: string; value: string }[] = [
    { label: 'stats.date_range_7d',  value: '7'   },
    { label: 'stats.date_range_30d', value: '30'  },
    { label: 'stats.date_range_90d', value: '90'  },
    { label: 'stats.date_range_all', value: 'all' },
];

export default function StatisticsPage() {
    const { t } = useTranslation();
    const { user } = useAuthStore();
    const userId = user?.id;

    const [cardDateRange, setCardDateRange] = useState<DateRangeDays>(30);
    const [reviewDateRange, setReviewDateRange] = useState<DateRangeDays>(30);

    const { data: examProfile } = useExamProfile();
    const examKey = examProfile?.exam_key;

    const { data: todaySummary } = useTodaySummary(userId);
    const { data: cardCounts } = useCardCountsByMaturity(userId);
    const { data: retention } = useRetentionByMaturity(userId);
    const { data: reviewHistory = [], isSuccess: historyLoaded } = useReviewHistory(userId);
    const { data: decks = [] } = useDecks();
    const { goToStudyHub, goToDecks } = useAppNavigation();
    const { data: missedCardData, isLoading: isMissedLoading } = useMissedCardStats(userId, examKey, cardDateRange);
    const { data: missRateTrendData = [] } = useMissRateTrend(userId, reviewDateRange);

    function parseDateRange(value: string): DateRangeDays {
        if (value === 'all') return null;
        return Number(value) as DateRangeDays;
    }

    // Nothing reviewed yet (SEKEL-166): say when stats will appear and offer
    // the way there, instead of a page of empty charts.
    if (historyLoaded && reviewHistory.length === 0) {
        const hasDecks = decks.length > 0;
        return (
            <div className="statistics-page" data-tour-id="statistics-page">
                <div className="page-header">
                    <h2>{t('stats.title')}</h2>
                </div>
                <div className="stats-empty-state" data-testid="stats-empty">
                    <BarChart3 size={40} aria-hidden className="stats-empty-state__icon" />
                    <h3>{t('stats.empty_title')}</h3>
                    <p>{t('stats.empty_desc')}</p>
                    <Button variant="primary" onClick={() => (hasDecks ? goToStudyHub() : goToDecks())} data-testid="stats-empty-cta">
                        {hasDecks ? t('stats.empty_cta_study') : t('stats.empty_cta_decks')}
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div className="statistics-page" data-tour-id="statistics-page">
            <div className="page-header">
                <h2>{t('stats.title')}</h2>
                <p className="text-muted">{t('stats.subtitle')}</p>
            </div>

            <Tabs defaultTab="overview">
                <TabList>
                    <Tab id="overview">{t('stats.tab_overview')}</Tab>
                    <Tab id="cards">{t('stats.tab_cards')}</Tab>
                    <Tab id="reviews">{t('stats.tab_reviews')}</Tab>
                </TabList>

                {/* ── Overview Tab ─────────────────────────────────── */}
                <TabPanel id="overview">
                    <div className="stats-tab-content">
                        {todaySummary && <TodaySummaryCard data={todaySummary} />}

                        <div className="stats-row">
                            <TrueRetentionCard />
                            {retention && <RetentionTable data={retention} />}
                        </div>

                        <DueForecastPanel />

                        <CalibrationCard />

                        <QuestionBankStatsCard />

                        <div className="stats-row">
                            {cardCounts && <CardCountsPieChart data={cardCounts} />}
                        </div>

                        <ReviewHeatmap data={reviewHistory} />
                    </div>
                </TabPanel>

                {/* ── Cards Tab ────────────────────────────────────── */}
                <TabPanel id="cards">
                    <div className="stats-tab-content">
                        {cardCounts && <CardCountsPieChart data={cardCounts} />}

                        <div className="stats-controls-row">
                            <Select
                                containerClassName="stats-date-select-wrap"
                                className="stats-date-select"
                                value={cardDateRange == null ? 'all' : String(cardDateRange)}
                                onChange={e => setCardDateRange(parseDateRange(e.target.value))}
                                options={DATE_RANGE_OPTIONS.map(opt => ({ value: opt.value, label: t(opt.label) }))}
                            />
                        </div>

                        {examKey ? (
                            missedCardData && (
                                <MissedTopicsBreakdown data={missedCardData} isLoading={isMissedLoading} />
                            )
                        ) : (
                            <p className="stats-empty">{t('stats.no_exam_profile_breakdown')}</p>
                        )}
                    </div>
                </TabPanel>

                {/* ── Reviews Tab ──────────────────────────────────── */}
                <TabPanel id="reviews">
                    <div className="stats-tab-content">
                        <div className="stats-controls-row">
                            <Select
                                containerClassName="stats-date-select-wrap"
                                className="stats-date-select"
                                value={reviewDateRange == null ? 'all' : String(reviewDateRange)}
                                onChange={e => setReviewDateRange(parseDateRange(e.target.value))}
                                options={DATE_RANGE_OPTIONS.map(opt => ({ value: opt.value, label: t(opt.label) }))}
                            />
                        </div>

                        <ReviewHeatmap data={reviewHistory} />
                        <MissRateTrendChart data={missRateTrendData} />
                    </div>
                </TabPanel>
            </Tabs>
        </div>
    );
}
