import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles, Calendar, Layers, BookOpen, Target } from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { useSekelIntelligence } from '../../hooks/useSekelIntelligence';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useDueCardsFocusedCrossDeck } from '../../hooks/useDecks';
import { useTodayStudyPlan } from '../../hooks/useTodayStudyPlan';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import TodayCta from './TodayCta';
import './StudyHub.css';

function pct(n: number): string {
    return `${Math.round(n * 100)}%`;
}

function weightLabel(min: number, max: number): string {
    return `${Math.round(min)}–${Math.round(max)}%`;
}

function accuracyColor(accuracy: number): string {
    if (accuracy < 0.70) return 'var(--danger)';
    if (accuracy < 0.85) return 'var(--warning)';
    return 'var(--teal)';
}

/**
 * The routed /study hub (SEKEL-137) — the pre-session summary that launches the
 * two cross-deck modes. It adapts to whether the user's cards are classified:
 * Review All always works; Focused unlocks once SEKEL Intelligence has weak
 * systems to target.
 */
export default function StudyHub() {
    const { t } = useTranslation();
    const [searchParams] = useSearchParams();
    const emphasizeFocused = searchParams.get('intent') === 'focused';

    const userId = useAuthStore((s) => s.user?.id);
    const { data: intelligence } = useSekelIntelligence(userId);
    const { data: examProfile } = useExamProfile();
    const examKey = examProfile?.exam_key;
    const { goToCrossDeckSession } = useAppNavigation();

    // Scope: default to the active plan's decks when a plan exists, else all decks.
    // The user can override with the toggle; the override sticks until they leave.
    // The today CTA resolves the same scope through the same hook as the Dashboard.
    const [scopePref, setScopePref] = useState<'plan' | 'all' | null>(null);
    const today = useTodayStudyPlan(scopePref ?? undefined);
    const {
        scope, hasPlan, planDeckIds, scopeDeckIds, scopedDecks, planScoped,
        newDoneToday, planNewTarget, globalNewRemaining, perDeckActionable, caughtUp,
    } = today;
    const reviewAllCount = today.dueCount;
    const perDeck = scopedDecks.map((deck) => ({ deck, actionable: perDeckActionable[deck.id] ?? 0 }));

    // Plain-language note about the plan's daily new-card budget, so a used-up
    // budget reads as "target met" rather than "where did my new cards go?".
    const newBudgetNote = planScoped && planNewTarget > 0
        ? (globalNewRemaining === 0
            ? t('studyHub.new_done', {
                defaultValue: "You've done today's new cards ({{done}}/{{target}}) — new cards resume tomorrow.",
                done: newDoneToday, target: planNewTarget,
            })
            : t('studyHub.new_left', {
                defaultValue: '{{count}} new cards left today.',
                count: globalNewRemaining,
            }))
        : null;

    // Weak-system (Focused) targeting from SEKEL Intelligence.
    const hasClassifications = intelligence?.hasClassifications ?? false;
    const breakdown = intelligence?.systemBreakdown ?? [];
    type Tested = typeof breakdown[number] & { accuracy: number };
    const weakSystems = breakdown
        .filter((s): s is Tested => s.accuracy !== null && s.accuracy < 0.80)
        .sort((a, b) => {
            const scoreA = (1 - a.accuracy) * ((a.blueprintWeightMin + a.blueprintWeightMax) / 2);
            const scoreB = (1 - b.accuracy) * ((b.blueprintWeightMin + b.blueprintWeightMax) / 2);
            return scoreB - scoreA;
        });
    const weakSystemKeys = weakSystems.map((s) => s.systemKey);
    const focusedAvailable = hasClassifications && weakSystemKeys.length > 0;

    // Count the ACTUAL focused queue — scope- and daily-limit-aware — using the same
    // query the session runs, so the badge equals exactly what Begin serves.
    const focusedQuery = useDueCardsFocusedCrossDeck(scopeDeckIds, weakSystemKeys, examKey, focusedAvailable);
    const focusedLoading = focusedAvailable && focusedQuery.isLoading;
    const focusedCount = focusedQuery.data?.length ?? 0;

    const daysUntilExam = intelligence?.daysUntilExam ?? null;
    const examLabel = intelligence?.examLabel ?? null;

    const beginReviewAll = () => goToCrossDeckSession({ scope });
    const beginFocused = () => goToCrossDeckSession({ scope, focus: true, systemKeys: weakSystemKeys });

    return (
        <div className="study-hub" data-testid="study-hub">
            <div className="study-hub__header">
                <div>
                    <h1 className="page-title">{t('nav.study', { defaultValue: 'Study' })}</h1>
                    <p className="study-hub__subtitle">
                        {t('studyHub.subtitle', { defaultValue: 'Review across your decks — everything due, or just your weak systems.' })}
                    </p>
                </div>
                {daysUntilExam !== null && examLabel && (
                    <div className="study-hub__exam-chip">
                        <Calendar size={14} />
                        <span>
                            {daysUntilExam > 0
                                ? t('studyHub.days_until_exam', { count: daysUntilExam, exam: examLabel })
                                : daysUntilExam === 0
                                    ? t('studyHub.exam_today', { defaultValue: '{{exam}} is today', exam: examLabel })
                                    : t('studyHub.exam_passed', { defaultValue: '{{exam}} has passed', exam: examLabel })}
                        </span>
                    </div>
                )}
            </div>

            {/* Scope toggle — only meaningful when a plan scopes a subset of decks */}
            {hasPlan && planDeckIds && planDeckIds.length > 0 && (
                <div className="study-hub__scope" role="tablist" aria-label={t('studyHub.scope_label', { defaultValue: 'Deck scope' })}>
                    <button
                        role="tab"
                        aria-selected={scope === 'plan'}
                        className={`study-hub__scope-btn ${scope === 'plan' ? 'is-active' : ''}`}
                        onClick={() => setScopePref('plan')}
                    >
                        {t('studyHub.scope_plan', { defaultValue: 'Plan decks' })}
                    </button>
                    <button
                        role="tab"
                        aria-selected={scope === 'all'}
                        className={`study-hub__scope-btn ${scope === 'all' ? 'is-active' : ''}`}
                        onClick={() => setScopePref('all')}
                    >
                        {t('studyHub.scope_all', { defaultValue: 'All decks' })}
                    </button>
                </div>
            )}

            {/* The one "today" call to action — same component and session as the Dashboard's. */}
            <TodayCta plan={today} />

            {newBudgetNote && (
                <p className="study-hub__budget-note" style={{ margin: '2px 2px 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                    {newBudgetNote}
                </p>
            )}

            <div className="study-hub__modes">
                {/* Review All */}
                <div className="study-hub__mode-card">
                    <div className="study-hub__mode-head">
                        <BookOpen size={18} className="study-hub__mode-icon" />
                        <div>
                            <h3 className="study-hub__mode-title">{t('study.review_all_title', { defaultValue: 'Review All' })}</h3>
                            <p className="study-hub__mode-desc">
                                {t('studyHub.review_all_desc', { defaultValue: 'Every due card across your decks, interleaved.' })}
                            </p>
                            {/* Interleaving is a desirable difficulty — say so, so the
                                harder feel isn't read as doing badly. */}
                            <p className="study-hub__mode-desc study-hub__mode-desc--hint" data-testid="review-all-desirable-difficulty">
                                {t('study.desirable_difficulty')}
                            </p>
                        </div>
                    </div>

                    {reviewAllCount > 0 && perDeck.length > 0 && (
                        <div className="study-hub__per-deck">
                            {perDeck.map(({ deck, actionable }) => (
                                <div key={deck.id} className="study-hub__per-deck-row">
                                    <span className="study-hub__per-deck-name">{deck.name}</span>
                                    <span className={`study-hub__per-deck-count ${actionable === 0 ? 'is-zero' : ''}`}>{actionable}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Secondary: the today CTA above is the primary path into this session. */}
                    <button
                        className="study-hub__begin study-hub__begin--muted"
                        onClick={beginReviewAll}
                        disabled={reviewAllCount === 0}
                        data-testid="begin-review-all"
                    >
                        {reviewAllCount === 0
                            ? t('studyHub.nothing_due', { defaultValue: 'Nothing due right now' })
                            : caughtUp
                                ? t('studyHub.finish_learning', { defaultValue: 'Finish learning ({{count}}) →', count: reviewAllCount })
                                : t('studyHub.begin_review_all', { defaultValue: 'Begin Review All ({{count}}) →', count: reviewAllCount })}
                    </button>
                </div>

                {/* Focused (SEKEL Intelligence) */}
                <div className={`study-hub__mode-card ${!focusedAvailable ? 'is-locked' : ''} ${emphasizeFocused && focusedAvailable ? 'is-emphasized' : ''}`}>
                    <div className="study-hub__mode-head">
                        <Sparkles size={18} className="study-hub__mode-icon study-hub__mode-icon--teal" />
                        <div>
                            <h3 className="study-hub__mode-title">{t('study.focused_title', { defaultValue: 'Focused Session' })}</h3>
                            <p className="study-hub__mode-desc">
                                {t('studyHub.focused_desc', { defaultValue: 'Due cards in the blueprint systems you are weakest in.' })}
                            </p>
                        </div>
                    </div>

                    {focusedAvailable ? (
                        <>
                            <div className="study-hub__weak-systems">
                                {weakSystems.map((s) => (
                                    <div key={s.systemKey} className="study-hub__weak-row">
                                        <span className="study-hub__weak-name">{s.label}</span>
                                        <div className="study-hub__weak-bar-wrap">
                                            <div
                                                className="study-hub__weak-bar"
                                                style={{ width: pct(s.accuracy), background: accuracyColor(s.accuracy) }}
                                            />
                                        </div>
                                        <span className="study-hub__weak-pct" style={{ color: accuracyColor(s.accuracy) }}>{pct(s.accuracy)}</span>
                                        <span className="study-hub__weak-meta">
                                            <Layers size={11} /> {weightLabel(s.blueprintWeightMin, s.blueprintWeightMax)}
                                        </span>
                                    </div>
                                ))}
                            </div>
                            <button
                                className="study-hub__begin study-hub__begin--teal"
                                onClick={beginFocused}
                                disabled={focusedLoading || focusedCount === 0}
                                data-testid="begin-focused"
                            >
                                {t('studyHub.begin_focused', { defaultValue: 'Begin Focused ({{count}}) →', count: focusedLoading ? '…' : focusedCount })}
                            </button>
                        </>
                    ) : (
                        <div className="study-hub__locked">
                            <Target size={16} />
                            <p>{t('studyHub.classify_to_unlock', { defaultValue: 'Classify your cards to unlock focused weak-system sessions.' })}</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
