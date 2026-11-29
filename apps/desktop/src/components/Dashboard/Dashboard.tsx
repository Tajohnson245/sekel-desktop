import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Zap, CalendarDays, MessageSquare } from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { useProfileStore } from '../../stores/profileStore';
import { useSekelIntelligence } from '../../hooks/useSekelIntelligence';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useActivePlan, usePlanProgress } from '../../hooks/usePlan';
import { useReviewHistory } from '../../hooks/useSessions';
import { useTodaySummary, useCardCountsByMaturity } from '../../hooks/useStatistics';
import { useDecks, useDeckStats, useDeckClassificationCount } from '../../hooks/useDecks';
import { useDeckDueCounts } from '../../hooks/useDeckDueCounts';
import { isExamDateSet } from '../../lib/queries';
import { daysUntilExamLocal } from '../../lib/planMath';
import { localDateKey } from '../../lib/localDate';
import { getGreeting } from '../../lib/timeOfDay';
import { computeStreak } from '../../lib/streak';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { useTodayStudyPlan } from '../../hooks/useTodayStudyPlan';
import { QUICK_SESSION_CARDS } from '../../lib/studyBudget';
import TodayCta from '../Study/TodayCta';
import type { Deck } from '../../lib/types';
import SekelIntelligencePanel, { IntelligenceHiddenBar } from './SekelIntelligencePanel';
import { FeedbackSection } from '../Profile/FeedbackSection';
import StreakPanel from './StreakPanel';
import GetStartedEmptyState from '../Onboarding/GetStartedEmptyState';
import StudyPlanSummary from '../StudyPlan/StudyPlanSummary';
import './Dashboard.css';

// ── Zone 1 — Hero stat card ──────────────────────────────────────────────────

interface StatCardProps {
    label: string;
    value: string | number | null;
    unit?: string;
    sub?: string | null;
    emptyPrompt?: string;
    onEmptyClick?: () => void;
    highlight?: 'warn' | 'success';
    /** Count-triad accent for the big number (spec §2.3), e.g. var(--teal). */
    valueColor?: string;
    /** Hover explanation of what the number measures. */
    title?: string;
}

function StatCard({ label, value, unit, sub, emptyPrompt, onEmptyClick, highlight, valueColor, title }: StatCardProps) {
    if (value === null && emptyPrompt) {
        return (
            <div className="db-stat-card db-stat-card--empty" title={title}>
                <span className="db-stat-card__label">{label}</span>
                <button className="db-stat-card__empty-prompt" onClick={onEmptyClick}>
                    {emptyPrompt} →
                </button>
            </div>
        );
    }
    // Zero values render SLATE (spec §2.3); otherwise the card's own accent.
    const color = value === 0 || value === null ? 'var(--slate)' : (valueColor ?? 'var(--paper)');
    return (
        <div className={`db-stat-card${highlight ? ` db-stat-card--${highlight}` : ''}`} title={title}>
            <span className="db-stat-card__label">{label}</span>
            <div className="db-stat-card__value-row">
                <span className="db-stat-card__value" style={{ color }}>{value ?? '—'}</span>
                {unit && <span className="db-stat-card__unit">{unit}</span>}
            </div>
            {sub && <span className="db-stat-card__sub">{sub}</span>}
        </div>
    );
}

// ── Zone 3 — Exam readiness indicator ───────────────────────────────────────

type ReadinessLevel = 'strong' | 'ok' | 'needs-work' | 'no-data';

function readinessLevel(accuracy: number | null, hasData: boolean): ReadinessLevel {
    if (!hasData || accuracy === null) return 'no-data';
    if (accuracy >= 0.85) return 'strong';
    if (accuracy >= 0.70) return 'ok';
    return 'needs-work';
}

const READINESS_LABEL_KEYS: Record<ReadinessLevel, string> = {
    strong:       'dashboard.readiness_strong',
    ok:           'dashboard.readiness_ok',
    'needs-work': 'dashboard.readiness_needs_work',
    'no-data':    'dashboard.readiness_no_data',
};

// ── Zone 4 — Per-deck health row ─────────────────────────────────────────────

interface DeckHealthRowProps {
    deck: Deck;
    userId: string;
    examKey?: string;
}

function DeckHealthRow({ deck, userId, examKey }: DeckHealthRowProps) {
    const { t } = useTranslation();
    const { data: stats } = useDeckStats(deck.id);
    const { data: maturity } = useCardCountsByMaturity(userId, deck.id);
    // Classified count is only queryable when an exam is set
    const { data: classCount } = useDeckClassificationCount(examKey ? deck.id : null, examKey);

    const totalCards = maturity != null
        ? maturity.newCount + maturity.learningCount + maturity.youngCount + maturity.matureCount
        : null;

    const dueCards = stats != null
        ? stats.newCount + stats.learningCount + stats.reviewCount
        : null;

    // NOTE: A per-deck "3+ days overdue" indicator is not available from existing IPC handlers.
    // It would require a new query: SELECT COUNT(*) FROM cards WHERE state='review' AND due < datetime('now','-3 days').
    // Excluded here per the constraint to not create new backend logic.

    return (
        <div className="db-deck-row">
            <span className="db-deck-row__name">{deck.name}</span>
            <div className="db-deck-row__pills">
                {totalCards != null && (
                    <span className="db-deck-row__pill">{t('dashboard.deck_cards', { count: totalCards })}</span>
                )}
                {examKey && classCount != null && (
                    <span className="db-deck-row__pill db-deck-row__pill--muted">
                        {t('dashboard.deck_classified', { count: classCount.classified })}
                    </span>
                )}
                {dueCards != null && dueCards > 0 && (
                    <span className="db-deck-row__pill db-deck-row__pill--due">
                        {t('dashboard.deck_due', { count: dueCards })}
                    </span>
                )}
                {dueCards === 0 && (
                    <span className="db-deck-row__pill db-deck-row__pill--done">{t('dashboard.deck_caught_up')}</span>
                )}
            </div>
        </div>
    );
}

// ── Main Dashboard ───────────────────────────────────────────────────────────

export default function Dashboard() {
    const navigate = useNavigate();
    const { t, i18n } = useTranslation();
    const { goToProfile, goToDecks, goToStudyHub, goToCrossDeckSession } = useAppNavigation();

    const { user } = useAuthStore();
    const userId = user?.id;
    const { profile, fetchProfile, updateProfile } = useProfileStore();

    const [showFeedback, setShowFeedback] = useState(false);

    useEffect(() => {
        if (userId && !profile) fetchProfile(userId);
    }, [userId, profile, fetchProfile]);

    // ── Data fetching — all in parallel ──────────────────────────────────────
    const { data: intelligence }                          = useSekelIntelligence(userId);
    const { data: examProfile }                           = useExamProfile();
    // Scope the plan to the current exam so a plan left over from a previous
    // exam doesn't surface here. Treat "no exam profile" as "no plan" too.
    const { data: rawActivePlan, isLoading: planLoad }    = useActivePlan(examProfile?.exam_key);
    const activePlanResult                                = examProfile === null ? null : rawActivePlan;
    const { data: planProgress }                          = usePlanProgress(activePlanResult?.plan);
    // Reconciled due total — same source as the sidebar pills and the Decks
    // summary (spec §10: numbers reconcile across screens).
    const { totalDue: dueCount }                          = useDeckDueCounts();
    const { data: todaySummary }                          = useTodaySummary(userId);
    const { data: decks = [], isSuccess: decksLoaded }    = useDecks();
    const { data: reviewHistory = [] }                    = useReviewHistory(userId);
    // The one "today" CTA — same resolution and session as the Study Hub's.
    const todayPlan                                       = useTodayStudyPlan();

    // ── Derived values ────────────────────────────────────────────────────────
    const intelligenceEnabled = profile?.intelligence_enabled ?? true;

    const hasExamDate = examProfile != null && isExamDateSet(examProfile.exam_date);
    // Whole LOCAL calendar days: 0 on exam day, negative once it has passed.
    const daysUntilExam = hasExamDate ? daysUntilExamLocal(examProfile!.exam_date) : null;
    const examPassed = daysUntilExam !== null && daysUntilExam < 0;

    const todayKey = localDateKey(new Date());
    const streak = useMemo(
        () => computeStreak(reviewHistory.map(r => r.date), todayKey),
        [reviewHistory, todayKey],
    );
    const completedToday = todaySummary?.totalReviews ?? 0;

    const hasActivePlan = activePlanResult != null;
    const studiedToday  = planProgress?.studiedToday ?? 0;
    const planTarget    = activePlanResult?.plan.cardsPerDay ?? 0;
    const onPace        = !hasActivePlan || studiedToday >= planTarget;

    // Share of today's reviews not rated Again: same-day accuracy, not
    // long-term retention (learning steps and relearns count too).
    const todayAccuracy = todaySummary && todaySummary.totalReviews > 0
        ? Math.round(((todaySummary.totalReviews - todaySummary.againCount) / todaySummary.totalReviews) * 100)
        : null;

    // Zone 3 — systems sorted by blueprint weight midpoint descending
    const readinessSystems = (intelligence?.systemBreakdown ?? [])
        .slice()
        .sort((a, b) => {
            const midA = (a.blueprintWeightMin + a.blueprintWeightMax) / 2;
            const midB = (b.blueprintWeightMin + b.blueprintWeightMax) / 2;
            return midB - midA;
        });

    const showReadiness = hasExamDate && !!intelligence?.hasClassifications && readinessSystems.length > 0;

    const greeting = getGreeting();
    const today = new Date().toLocaleDateString(i18n.language, { weekday: 'long', month: 'long', day: 'numeric' });
    // Prefer the live-recomputed view (current exam date / unseen pool / classifications);
    // fall back to the frozen commit-time snapshot when a recompute isn't available.
    const planView = activePlanResult ? (activePlanResult.liveView ?? activePlanResult.plan.snapshot) : null;
    // No "projected by exam day" figure once the exam is behind us.
    const projectedCoverage = planView && !examPassed
        ? Math.round(planView.projectedCoverage * 100)
        : null;
    const newToday = todaySummary?.newCount ?? null;
    // No decks yet (SEKEL-166): the page becomes three ways to a first review.
    const noDecks = decksLoaded && decks.length === 0;

    return (
        <div className="dashboard">

            {/* ── Header (spec §7.1) ────────────────────────────────────────── */}
            <div className="dash-header">
                <div>
                    <h1 className="page-title">{t('dashboard.todays_plan')}</h1>
                    <p className="dash-header__meta">
                        {greeting} — {today}
                        {hasActivePlan && <span className="dash-header__rebalanced"> · {t('dashboard.rebalanced_today')}</span>}
                    </p>
                </div>
                <button className="btn btn-primary dash-generate" onClick={() => navigate('/documents')}>
                    ✦ {t('dashboard.generate_cards')}
                </button>
            </div>

            {/* ── Today's one call to action (SEKEL-161), or how to get started ─ */}
            {noDecks ? (
                <GetStartedEmptyState surface="dashboard" />
            ) : (
                <div data-tour-id="today-cta">
                    <TodayCta plan={todayPlan} />
                </div>
            )}

            {/* ── The study plan: an if-then implementation intention (SEKEL-166) */}
            <StudyPlanSummary />

            {!noDecks && (<>
                {/* ── Exam hero (teal feature panel, spec §7.1) ─────────────────── */}
                {hasExamDate ? (
                    <div className="panel feature-panel exam-hero">
                        <div className="exam-hero__main">
                            <span className="exam-hero__blueprint">{examProfile!.exam_label}</span>
                            <div className="exam-hero__countdown">
                                {daysUntilExam! > 0 ? (
                                    <>
                                        {daysUntilExam}{' '}
                                        <span className="exam-hero__countdown-unit">
                                            {t('dashboard.days_until_exam', { count: daysUntilExam! })}
                                        </span>
                                    </>
                                ) : daysUntilExam === 0 ? t('dashboard.exam_day') : t('dashboard.exam_passed')}
                            </div>
                            <div className="exam-hero__pace">
                                {onPace ? t('dashboard.on_pace') : t('dashboard.behind_plan')}
                                {projectedCoverage !== null && ` · ${t('dashboard.projected_coverage_by_exam', { pct: projectedCoverage })}`}
                            </div>
                        </div>
                        {projectedCoverage !== null && (
                            <div className="exam-hero__mastery">
                                <span className="exam-hero__mastery-num">{projectedCoverage}%</span>
                                <span className="exam-hero__mastery-label">{t('dashboard.projected_coverage')}</span>
                            </div>
                        )}
                    </div>
                ) : (
                    <button className="panel exam-hero exam-hero--empty" onClick={() => goToProfile('study')}>
                        {t('dashboard.set_exam_date_pace')} →
                    </button>
                )}

                {/* ── Count-triad stat row (spec §7.1) ──────────────────────────── */}
                <div className="db-hero" data-tour-id="dashboard-hero-row">
                    <StatCard
                        label={t('dashboard.due_today')}
                        value={dueCount}
                        valueColor="var(--teal)"
                        sub={completedToday > 0 ? t('dashboard.completed_today', { count: completedToday }) : t('dashboard.none_completed')}
                    />
                    <StatCard
                        label={t('dashboard.new_cards')}
                        value={newToday}
                        valueColor="var(--violet)"
                        unit={t('dashboard.unit_cards', { count: newToday ?? 0 })}
                        sub={newToday && newToday > 0 ? t('dashboard.introduced_today') : null}
                        emptyPrompt={newToday === null ? t('dashboard.no_new_cards') : undefined}
                        onEmptyClick={() => goToDecks()}
                    />
                    <StatCard
                        label={t('dashboard.accuracy_today')}
                        title={t('dashboard.accuracy_today_tooltip')}
                        value={todayAccuracy}
                        valueColor="var(--amber)"
                        unit={todayAccuracy !== null ? '%' : undefined}
                        sub={t('dashboard.today')}
                        emptyPrompt={todayAccuracy === null ? t('dashboard.no_reviews_today') : undefined}
                        onEmptyClick={() => goToDecks()}
                    />
                    <StatCard
                        label={t('dashboard.avg_load')}
                        value={hasActivePlan ? planTarget : (completedToday > 0 ? completedToday : null)}
                        valueColor="var(--mist)"
                        unit={t('dashboard.cards_per_day')}
                        sub={hasActivePlan ? t('dashboard.done_today', { count: studiedToday }) : null}
                        emptyPrompt={!hasActivePlan && completedToday === 0 ? t('dashboard.build_plan_prompt') : undefined}
                        onEmptyClick={() => navigate('/plan')}
                    />
                </div>

                {/* ── Forgiving streak + weekly goal (lib/streak) ───────────────── */}
                <StreakPanel
                    streak={streak}
                    today={todayKey}
                    onStartStudy={() => goToCrossDeckSession({ scope: todayPlan.scope })}
                    onCatchUp={() => goToCrossDeckSession({ scope: todayPlan.scope, limit: QUICK_SESSION_CARDS })}
                />

                {/* ── Zone 2: SEKEL Intelligence ────────────────────────────────── */}
                <div className="db-section" data-tour-id="dashboard-intelligence">
                    {intelligence ? (
                        intelligenceEnabled ? (
                            <SekelIntelligencePanel
                                intelligence={intelligence}
                                onStartFocused={() => goToStudyHub('focused')}
                                onHide={() => userId && updateProfile(userId, { intelligence_enabled: false })}
                                onGoToProfile={() => goToProfile('study')}
                                onGoToDecks={() => goToDecks()}
                            />
                        ) : (
                            <IntelligenceHiddenBar
                                onShow={() => userId && updateProfile(userId, { intelligence_enabled: true })}
                            />
                        )
                    ) : null}
                </div>

                {/* Soft plan nudge — only when exam date set but no active plan */}
                {!planLoad && !hasActivePlan && hasExamDate && (
                    <p className="dashboard-plan-nudge">
                        {t('dashboard.no_plan_yet')}{' '}
                        <button className="dashboard-plan-nudge__link" onClick={() => navigate('/plan')}>
                            {t('dashboard.build_plan_link')} →
                        </button>
                    </p>
                )}

                {/* ── Plan Overview ───────────────────────────────────────────── */}
                <section className="dash-section" data-tour-id="dashboard-plan-overview">
                    <div className="dash-section__row">
                        {/* Plan Overview */}
                        <div className="db-card">
                            <div className="db-card__header">
                                <h3 className="db-card__title">{t('dashboard.plan_overview')}</h3>
                                {activePlanResult && (
                                    <button
                                        className="db-card__subtitle-link"
                                        onClick={() => navigate('/plan')}
                                    >
                                        {t('dashboard.view_plan')} →
                                    </button>
                                )}
                            </div>
                            {activePlanResult ? (
                                <div className="db-plan-overview">
                                    <div className="db-plan-row">
                                        <span className="db-plan-row__label">{t('dashboard.todays_target')}</span>
                                        <span className="db-plan-row__value">
                                            {planProgress?.studiedToday ?? 0}
                                            <span className="db-plan-row__of"> {t('dashboard.of_new_cards', { count: activePlanResult.plan.cardsPerDay })}</span>
                                        </span>
                                    </div>
                                    <div className="db-plan-progress-bar">
                                        <div
                                            className="db-plan-progress-bar__fill"
                                            style={{
                                                width: `${Math.min(100, Math.round(((planProgress?.studiedToday ?? 0) / activePlanResult.plan.cardsPerDay) * 100))}%`,
                                            }}
                                        />
                                    </div>
                                    <div className="db-plan-stats">
                                        {planProgress != null && (
                                            <div className="db-plan-stat">
                                                <span className="db-plan-stat__value">{planProgress.studiedSincePlanStart}</span>
                                                <span className="db-plan-stat__label">{t('dashboard.stat_introduced')}</span>
                                            </div>
                                        )}
                                        {planProgress != null && (
                                            <div className="db-plan-stat">
                                                <span className="db-plan-stat__value">{planProgress.currentUnseen}</span>
                                                <span className="db-plan-stat__label">{t('dashboard.stat_unseen')}</span>
                                            </div>
                                        )}
                                        <div className="db-plan-stat">
                                            <span className="db-plan-stat__value">
                                                {projectedCoverage !== null ? `${projectedCoverage}%` : '—'}
                                            </span>
                                            <span className="db-plan-stat__label">{t('dashboard.stat_proj_coverage')}</span>
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <button
                                    className="db-stat-card__empty-prompt"
                                    onClick={() => navigate('/plan')}
                                >
                                    {t('dashboard.start_plan')} →
                                </button>
                            )}
                        </div>
                    </div>
                </section>

                {/* ── Your Decks ────────────────────────────────────────────────── */}
                {decks.length > 0 && (
                    <section className="dash-section" data-tour-id="dashboard-deck-health">
                        <h3 className="dash-section__title">{t('decks.your_decks')}</h3>
                        <div className="db-card">
                            <div className="db-card__header">
                                <h3 className="db-card__title">{t('dashboard.deck_health')}</h3>
                                {!hasExamDate && (
                                    <span className="db-card__subtitle">{t('dashboard.deck_health_no_exam')}</span>
                                )}
                            </div>
                            <div className="db-deck-list">
                                {decks.map(deck => (
                                    <DeckHealthRow
                                        key={deck.id}
                                        deck={deck}
                                        userId={userId!}
                                        examKey={examProfile?.exam_key}
                                    />
                                ))}
                            </div>
                        </div>
                    </section>
                )}

                {/* ── Exam Readiness ────────────────────────────────────────────── */}
                {showReadiness && (
                    <section className="dash-section" data-tour-id="dashboard-exam-readiness">
                        <h3 className="dash-section__title">{t('dashboard.exam_readiness')}</h3>
                        <div className="db-card db-card--readiness">
                            <div className="db-card__header">
                                <h3 className="db-card__title">{t('dashboard.by_blueprint_weight')}</h3>
                                <span className="db-card__subtitle">
                                    {examProfile!.exam_label}
                                </span>
                            </div>
                            <div className="db-readiness-table">
                                <div className="db-readiness-header">
                                    <span>{t('dashboard.col_system')}</span>
                                    <span>{t('dashboard.col_blueprint')}</span>
                                    <span title={t('dashboard.col_accuracy_tooltip')}>{t('dashboard.col_accuracy')}</span>
                                    <span>{t('dashboard.col_status')}</span>
                                </div>
                                {readinessSystems.map(system => {
                                    const hasData = system.totalReviewsInWindow > 0;
                                    const level   = readinessLevel(system.accuracy, hasData);
                                    return (
                                        <div key={system.systemKey} className="db-readiness-row">
                                            <span className="db-readiness-row__name">{system.label}</span>
                                            <span className="db-readiness-row__weight">
                                                {Math.round(system.blueprintWeightMin)}–{Math.round(system.blueprintWeightMax)}%
                                            </span>
                                            <span className="db-readiness-row__pct">
                                                {hasData && system.accuracy !== null ? `${Math.round(system.accuracy * 100)}%` : '—'}
                                            </span>
                                            <span className={`db-readiness-row__indicator db-readiness-row__indicator--${level}`}>
                                                {t(READINESS_LABEL_KEYS[level])}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </section>
                )}

                {/* ── Quick Actions ─────────────────────────────────────────────── */}
                <section className="dash-section" data-tour-id="dashboard-quick-actions">
                    <h3 className="dash-section__title">{t('dashboard.quick_actions')}</h3>
                    <div className="dash-quick-actions__grid">
                        <button
                            className="db-action-btn"
                            onClick={() => navigate('/documents')}
                        >
                            <Zap size={15} />
                            {t('dashboard.action_generate')}
                        </button>
                        <button
                            className="db-action-btn"
                            onClick={() => navigate('/plan')}
                        >
                            <CalendarDays size={15} />
                            {t('dashboard.action_plan')}
                        </button>
                        <button
                            className="db-action-btn"
                            onClick={() => setShowFeedback(true)}
                        >
                            <MessageSquare size={15} />
                            {t('dashboard.action_feedback')}
                        </button>
                    </div>
                </section>

            </>)}

            {/* Feedback Modal */}
            {showFeedback && (
                <FeedbackSection isOpen={showFeedback} onClose={() => setShowFeedback(false)} />
            )}
        </div>
    );
}
