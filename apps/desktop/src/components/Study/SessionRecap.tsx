import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, CalendarClock, Target, RotateCcw, ArrowRight, ChevronDown, ChevronUp, Flag as GoalIcon, Eye } from 'lucide-react';
import { Button, SessionAnalytics } from '../UI';
import { useAuthStore } from '../../stores/authStore';
import { useDecks, useDueInWindow } from '../../hooks/useDecks';
import { useDeckDueCounts } from '../../hooks/useDeckDueCounts';
import { useSessionClassificationBreakdown } from '../../hooks/useStatistics';
import { useTodayStudyPlan } from '../../hooks/useTodayStudyPlan';
import { estimateMinutes } from '../../lib/studyBudget';
import {
    deriveRecap,
    latestReflection,
    saveReflection,
    splitDuration,
    tomorrowWindow,
    type RatingLogEntry,
} from '../../lib/sessionRecap';
import type { GoalProgress, SessionGoal } from '../../lib/focusSession';
import type { StudySource } from './studySource';
import './SessionRecap.css';

export interface SessionRecapProps {
    source: StudySource;
    title: string;
    variant: 'standard' | 'quick' | 'misses';
    /** null for a practice-only pass (no session row was opened). */
    sessionId: string | null;
    log: RatingLogEntry[];
    onDone: () => void;
    onKeepGoing: () => void;
    onReviewMisses?: (cardIds: string[]) => void;
    /** The session goal the user set at the start, if any (SEKEL-167). */
    goal?: SessionGoal | null;
    goalProgress?: GoalProgress | null;
}

/**
 * Session-end recap (SEKEL-161). Feedback that answers the three questions
 * (Hattie & Timperley): how did it go (summary), what tripped me up (weakest
 * area, misses), and where to next (review misses / keep going / what's due
 * tomorrow) — plus an optional one-line self-reflection (Zimmerman) that is
 * echoed back at the next recap. Never blocks leaving.
 */
export default function SessionRecap({
    source, title, variant, sessionId, log, onDone, onKeepGoing, onReviewMisses, goal, goalProgress,
}: SessionRecapProps) {
    const { t } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id ?? '');
    const { data: decks = [] } = useDecks();

    const againCount = log.filter((e) => e.rating === 'again').length;
    const { data: systemBreakdown = [] } = useSessionClassificationBreakdown(sessionId, againCount > 0);

    const deckNames = useMemo(() => new Map(decks.map((d) => [d.id, d.name])), [decks]);
    const recap = useMemo(() => deriveRecap(
        log,
        deckNames,
        systemBreakdown.map((s) => ({ key: s.systemKey, label: s.systemLabel, missCount: s.missCount })),
    ), [log, deckNames, systemBreakdown]);

    // What's still due in this session's scope — drives "Keep going".
    const crossScope = source.kind === 'cross-deck' ? source.scope : undefined;
    const today = useTodayStudyPlan(crossScope);
    const { byDeck, isLoading: deckCountsLoading } = useDeckDueCounts();
    let moreDue: number | null;
    if (source.kind === 'cross-deck') {
        moreDue = today.isLoading ? null : today.dueCount;
    } else {
        const s = byDeck.get(source.deckId);
        moreDue = deckCountsLoading || !s ? null : s.newCount + s.learningCount + s.reviewCount;
    }

    // "Due tomorrow" for the same scope.
    const scopeDeckIds = source.kind === 'cross-deck' ? source.deckIds : [source.deckId];
    const tomorrow = useMemo(() => tomorrowWindow(), []);
    const { data: dueTomorrow } = useDueInWindow(scopeDeckIds, tomorrow.from, tomorrow.to);

    // Reflection — device-local, optional, never blocks.
    const [previousReflection] = useState(() => latestReflection());
    const [reflection, setReflection] = useState('');
    const [reflectionSaved, setReflectionSaved] = useState(false);
    const handleSaveReflection = () => {
        if (saveReflection(reflection, sessionId)) setReflectionSaved(true);
    };

    const [showDetails, setShowDetails] = useState(false);

    const time = splitDuration(recap.durationMs);
    const missCount = recap.missedCardIds.length;
    const canKeepGoing = moreDue != null && moreDue > 0;

    const heading = variant === 'quick'
        ? t('recap.title_quick')
        : variant === 'misses'
            ? t('recap.title_misses')
            : t('recap.title');

    return (
        <div className="study-session" data-testid="study-session">
            <div className="session-recap" data-testid="session-recap">
                <header className="session-recap__head">
                    <CheckCircle2 size={40} className="session-recap__icon" />
                    <div>
                        <h2 className="session-recap__title">{heading}</h2>
                        {/* A quick / misses pass is already named by the heading. */}
                        {variant === 'standard' && <p className="session-recap__subtitle">{title}</p>}
                    </div>
                </header>

                {/* The session goal: a calm acknowledgement, no confetti (SEKEL-167). */}
                {goal && goalProgress && (
                    goalProgress.met ? (
                        <div className="session-recap__goal is-met" role="status" data-testid="recap-goal-met">
                            <span className="session-recap__goal-badge" aria-hidden><GoalIcon size={16} /></span>
                            <div>
                                <p className="session-recap__goal-title">{t('focus.goal.met_title')}</p>
                                <p className="session-recap__goal-body">
                                    {goal.newCards > 0
                                        ? t('focus.goal.met_body_new', { reviews: goal.reviews, count: goal.newCards })
                                        : t('focus.goal.met_body', { count: goal.reviews })}
                                </p>
                            </div>
                        </div>
                    ) : (
                        <div className="session-recap__goal" data-testid="recap-goal-partial">
                            <span className="session-recap__goal-badge" aria-hidden><GoalIcon size={16} /></span>
                            <p className="session-recap__goal-body">
                                {t('focus.goal.partial', { done: goalProgress.done, total: goalProgress.total })}
                            </p>
                        </div>
                    )
                )}

                {recap.practiceOnly && (
                    <p className="session-recap__note" data-testid="recap-practice-note">{t('recap.practice_note')}</p>
                )}

                {/* How did it go */}
                <div className="session-recap__stats" data-testid="recap-stats">
                    <div className="session-recap__stat">
                        <span className="session-recap__stat-value" data-testid="recap-reviewed">{recap.reviewed}</span>
                        <span className="session-recap__stat-label">{t('recap.stat_reviewed', { count: recap.reviewed })}</span>
                    </div>
                    <div className="session-recap__stat">
                        <span className="session-recap__stat-value">
                            {time.unit === 'min'
                                ? t('recap.minutes_value', { count: time.value })
                                : t('recap.seconds_value', { count: time.value })}
                        </span>
                        <span className="session-recap__stat-label">{t('recap.stat_time')}</span>
                    </div>
                    <div className="session-recap__stat" title={t('study.footer.accuracy_tooltip')}>
                        <span className="session-recap__stat-value" data-testid="recap-accuracy">
                            {recap.accuracy != null ? `${recap.accuracy}%` : '—'}
                        </span>
                        <span className="session-recap__stat-label">{t('study.footer.accuracy')}</span>
                    </div>
                    <div className="session-recap__stat">
                        <span
                            className={`session-recap__stat-value ${recap.againCount > 0 ? 'is-again' : ''}`}
                            data-testid="recap-again"
                        >
                            {recap.againCount}
                        </span>
                        <span className="session-recap__stat-label">{t('recap.stat_again')}</span>
                    </div>
                </div>

                {/* Where to next */}
                <ul className="session-recap__next">
                    {recap.weakest && (
                        <li className="session-recap__item" data-testid="recap-weakest">
                            <Target size={16} className="session-recap__item-icon" />
                            <span>
                                <strong>{t('recap.weakest_label')}</strong>{' '}
                                {t(recap.weakest.kind === 'system' ? 'recap.weakest_system' : 'recap.weakest_deck', {
                                    name: recap.weakest.label,
                                    count: recap.weakest.againCount,
                                })}
                            </span>
                        </li>
                    )}
                    {/* Confident misses and their re-checks (SEKEL-168). */}
                    {recap.confidentMisses > 0 && (
                        <li className="session-recap__item" data-testid="recap-confident-misses">
                            <Eye size={16} className="session-recap__item-icon" />
                            <span>
                                {recap.rechecked >= recap.confidentMisses
                                    ? t('confidence.recap_rechecked', { count: recap.confidentMisses })
                                    : t('confidence.recap_partial', { count: recap.confidentMisses, done: recap.rechecked })}
                                {recap.rechecked > 0 && (
                                    <> {t('confidence.recap_right', { count: recap.recheckedRight, total: recap.rechecked })}</>
                                )}
                            </span>
                        </li>
                    )}
                    <li className="session-recap__item" data-testid="recap-tomorrow">
                        <CalendarClock size={16} className="session-recap__item-icon" />
                        <span>
                            <strong>{t('recap.tomorrow_label')}</strong>{' '}
                            {dueTomorrow == null
                                ? '…'
                                : dueTomorrow === 0
                                    ? t('recap.tomorrow_none')
                                    : t('recap.tomorrow_value', { count: dueTomorrow, min: estimateMinutes(dueTomorrow) })}
                        </span>
                    </li>
                </ul>

                <div className="session-recap__actions">
                    {missCount > 0 && onReviewMisses && (
                        <Button
                            variant="secondary"
                            onClick={() => onReviewMisses(recap.missedCardIds)}
                            icon={<RotateCcw size={15} />}
                            data-testid="recap-review-misses"
                        >
                            {t('recap.review_misses', { count: missCount })}
                        </Button>
                    )}
                    {canKeepGoing && (
                        <Button variant="primary" onClick={onKeepGoing} icon={<ArrowRight size={15} />} data-testid="recap-keep-going">
                            {t('recap.keep_going', { count: moreDue ?? 0 })}
                        </Button>
                    )}
                    <Button variant={canKeepGoing ? 'ghost' : 'primary'} onClick={onDone} data-testid="recap-done">
                        {t('recap.done')}
                    </Button>
                </div>

                {/* Optional self-reflection */}
                <div className="session-recap__reflect">
                    {previousReflection && (
                        <p className="session-recap__previous" data-testid="recap-previous-reflection">
                            {t('recap.reflection_previous', { text: previousReflection.text })}
                        </p>
                    )}
                    {reflectionSaved ? (
                        <p className="session-recap__saved" data-testid="recap-reflection-saved">{t('recap.reflection_saved')}</p>
                    ) : (
                        <>
                            <label className="session-recap__reflect-label" htmlFor="recap-reflection">
                                {t('recap.reflection_prompt')}
                            </label>
                            <div className="session-recap__reflect-row">
                                <input
                                    id="recap-reflection"
                                    className="session-recap__reflect-input"
                                    type="text"
                                    maxLength={500}
                                    value={reflection}
                                    placeholder={t('recap.reflection_placeholder')}
                                    onChange={(e) => setReflection(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') handleSaveReflection(); }}
                                    data-testid="recap-reflection-input"
                                />
                                <Button
                                    variant="secondary"
                                    onClick={handleSaveReflection}
                                    disabled={!reflection.trim()}
                                    data-testid="recap-reflection-save"
                                >
                                    {t('recap.reflection_save')}
                                </Button>
                            </div>
                        </>
                    )}
                </div>

                {sessionId && (
                    <div className="session-recap__details">
                        <button
                            type="button"
                            className="session-recap__details-toggle"
                            onClick={() => setShowDetails((v) => !v)}
                            aria-expanded={showDetails}
                        >
                            {showDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            {t('recap.details')}
                        </button>
                        {showDetails && (
                            <SessionAnalytics
                                embedded
                                sessionId={sessionId}
                                reviewedCount={recap.reviewed}
                                userId={userId}
                                deckName={title}
                            />
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
