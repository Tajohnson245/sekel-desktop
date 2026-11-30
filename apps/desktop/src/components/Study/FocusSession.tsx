import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Coffee, Flag as GoalIcon, X, CheckCircle2 } from 'lucide-react';
import {
    BREAK_LENGTH_MS, clampGoal, formatCountdown, type GoalProgress, type SessionGoal,
} from '../../lib/focusSession';
import { estimateMinutes } from '../../lib/studyBudget';
import './FocusSession.css';

/**
 * The focus-session wrapper's pieces (SEKEL-167): the optional goal at the
 * start of today's session, its progress ring in the header, the between-cards
 * break banner and the break screen.
 */

// ── Session goal ─────────────────────────────────────────────────────────────

interface GoalPromptProps {
    /** Prefilled from the session's queue (the today CTA's numbers); also the maximum. */
    suggested: SessionGoal;
    onSet: (goal: SessionGoal) => void;
    onDismiss: () => void;
}

/**
 * "Today's goal: clear N reviews + M new". Inline above the first card and
 * optional: pressing Space just starts studying without a goal.
 */
export function GoalPrompt({ suggested, onSet, onDismiss }: GoalPromptProps) {
    const { t } = useTranslation();
    const [reviews, setReviews] = useState(String(suggested.reviews));
    const [newCards, setNewCards] = useState(String(suggested.newCards));
    const submit = () => onSet(clampGoal({ reviews: Number(reviews), newCards: Number(newCards) }, suggested));
    const onKey = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); (e.target as HTMLElement).blur(); }
    };

    return (
        <form
            className="focus-goal-prompt"
            data-testid="goal-prompt"
            onSubmit={(e) => { e.preventDefault(); submit(); }}
            aria-label={t('focus.goal.prompt_label')}
        >
            <GoalIcon size={15} className="focus-goal-prompt__icon" aria-hidden />
            <span className="focus-goal-prompt__lead">{t('focus.goal.lead')}</span>
            <label className="focus-goal-prompt__field">
                <span>{t('focus.goal.clear')}</span>
                <input
                    type="number"
                    min={0}
                    max={suggested.reviews}
                    value={reviews}
                    onChange={(e) => setReviews(e.target.value)}
                    onKeyDown={onKey}
                    data-testid="goal-reviews"
                    aria-label={t('focus.goal.reviews_label')}
                />
                <span>{t('focus.goal.reviews', { count: Number(reviews) || 0 })}</span>
            </label>
            {suggested.newCards > 0 && (
                <label className="focus-goal-prompt__field">
                    <span>+</span>
                    <input
                        type="number"
                        min={0}
                        max={suggested.newCards}
                        value={newCards}
                        onChange={(e) => setNewCards(e.target.value)}
                        onKeyDown={onKey}
                        data-testid="goal-new"
                        aria-label={t('focus.goal.new_label')}
                    />
                    <span>{t('focus.goal.new')}</span>
                </label>
            )}
            <div className="focus-goal-prompt__actions">
                <button type="submit" className="focus-btn focus-btn--primary" data-testid="goal-set">
                    {t('focus.goal.set')}
                </button>
                <button
                    type="button"
                    className="focus-btn focus-btn--icon"
                    onClick={onDismiss}
                    aria-label={t('focus.goal.skip')}
                    title={t('focus.goal.skip')}
                    data-testid="goal-skip"
                >
                    <X size={14} />
                </button>
            </div>
        </form>
    );
}

interface GoalRingProps {
    progress: GoalProgress;
    /** Shown once the goal is met: end the session here and see the recap. */
    onWrapUp?: () => void;
}

const RING_R = 9;
const RING_C = 2 * Math.PI * RING_R;

/** The header's progress ring toward the session goal. */
export function GoalRing({ progress, onWrapUp }: GoalRingProps) {
    const { t } = useTranslation();
    const pct = Math.round(progress.fraction * 100);
    return (
        <div
            className={`focus-goal-ring ${progress.met ? 'is-met' : ''}`}
            data-testid="goal-progress"
            data-done={progress.done}
            data-total={progress.total}
            title={t('focus.goal.ring_tooltip', { done: progress.done, total: progress.total })}
        >
            {progress.met ? (
                <CheckCircle2 size={22} className="focus-goal-ring__check" aria-hidden />
            ) : (
                <svg width="24" height="24" viewBox="0 0 24 24" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
                    aria-label={t('focus.goal.ring_label')}>
                    <circle className="focus-goal-ring__track" cx="12" cy="12" r={RING_R} />
                    <circle
                        className="focus-goal-ring__bar"
                        cx="12" cy="12" r={RING_R}
                        transform="rotate(-90 12 12)"
                        strokeDasharray={RING_C}
                        strokeDashoffset={RING_C * (1 - progress.fraction)}
                    />
                </svg>
            )}
            <span className="focus-goal-ring__label">
                {progress.met
                    ? t('focus.goal.met_short')
                    : t('focus.goal.ring_value', { done: progress.done, total: progress.total })}
            </span>
            {progress.met && onWrapUp && (
                <button type="button" className="focus-btn focus-btn--ghost" onClick={onWrapUp} data-testid="goal-wrap-up">
                    {t('focus.goal.wrap_up')}
                </button>
            )}
        </div>
    );
}

// ── Breaks ───────────────────────────────────────────────────────────────────

interface BreakBannerProps {
    minutes: number;
    onTakeBreak: () => void;
    onKeepGoing: () => void;
}

/** Between cards, never mid-card. Non-blocking: studying on dismisses it. */
export function BreakBanner({ minutes, onTakeBreak, onKeepGoing }: BreakBannerProps) {
    const { t } = useTranslation();
    return (
        <div className="focus-break-banner" role="status" data-testid="break-banner">
            <Coffee size={16} className="focus-break-banner__icon" aria-hidden />
            <span className="focus-break-banner__text">{t('focus.break.banner', { count: minutes })}</span>
            <div className="focus-break-banner__actions">
                <button type="button" className="focus-btn focus-btn--primary" onClick={onTakeBreak} data-testid="break-take">
                    {t('focus.break.take')}
                </button>
                <button type="button" className="focus-btn focus-btn--ghost" onClick={onKeepGoing} data-testid="break-keep-going">
                    {t('focus.break.keep_going')}
                </button>
            </div>
        </div>
    );
}

interface BreakScreenProps {
    /** Date.now() when the break started. */
    startedAt: number;
    /** Cards still waiting in the frozen queue. */
    cardsLeft: number;
    onResume: () => void;
}

/**
 * The break: a calm countdown over the session (whose clocks are paused and
 * queue frozen). Resume any time; when the time is up it says what's next.
 */
export function BreakScreen({ startedAt, cardsLeft, onResume }: BreakScreenProps) {
    const { t } = useTranslation();
    const [now, setNow] = useState(() => Date.now());
    const resumeRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(id);
    }, []);
    useEffect(() => { resumeRef.current?.focus(); }, []);

    // Enter / Space / Esc resume — the study keys are off while the break shows.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onResume();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [onResume]);

    const remaining = Math.max(0, startedAt + BREAK_LENGTH_MS - now);
    const over = remaining === 0;
    const fraction = 1 - remaining / BREAK_LENGTH_MS;

    return (
        <div className="focus-break" role="dialog" aria-modal="true" aria-labelledby="focus-break-title" data-testid="break-screen">
            <div className="focus-break__panel">
                <Coffee size={28} className="focus-break__icon" aria-hidden />
                <h2 id="focus-break-title" className="focus-break__title">
                    {over ? t('focus.break.over_title') : t('focus.break.title')}
                </h2>
                {!over && (
                    <>
                        <p className="focus-break__countdown" data-testid="break-countdown" aria-live="off">
                            {formatCountdown(remaining)}
                        </p>
                        <div className="focus-break__bar" aria-hidden><span style={{ width: `${fraction * 100}%` }} /></div>
                        <p className="focus-break__hint">{t('focus.break.hint')}</p>
                    </>
                )}
                <p className="focus-break__next" data-testid="break-next">
                    {t('focus.break.next', { count: cardsLeft, min: estimateMinutes(cardsLeft) })}
                </p>
                <button
                    ref={resumeRef}
                    type="button"
                    className="focus-btn focus-btn--primary focus-btn--lg"
                    onClick={onResume}
                    data-testid="break-resume"
                >
                    {t('focus.break.resume')} <span className="kbd">Enter</span>
                </button>
                <p className="focus-break__paused">{t('focus.break.paused_note')}</p>
            </div>
        </div>
    );
}
