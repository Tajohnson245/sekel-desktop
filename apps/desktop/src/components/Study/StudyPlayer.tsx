import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { ArrowLeft, CheckCircle2, Flag, FileText, Eye, Lightbulb } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCompleteSession, useRecordReview, useUndoReview } from '../../hooks/useSessions';
import { useCardTriage } from '../../hooks/useDecks';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useYieldScores } from '../../hooks/useYield';
import { getSchedulingOptions } from '../../lib/fsrs';
import { isExamDateSet } from '../../lib/queries';
import type { YieldScoreRow } from '../../lib/queries';
import { useProfileStore } from '../../stores/profileStore';
import { useAuthStore } from '../../stores/authStore';
import { useUiPrefsStore } from '../../stores/uiPrefsStore';
import CardViewer from '../Card/CardViewer';
import RatingButtons from './RatingButtons';
import StudyTimer from './StudyTimer';
import { sourceKey, isFocusedSource, type StudySource } from './studySource';

import SessionRecap from './SessionRecap';
import CardActionsMenu, { type CardAction } from './CardActionsMenu';
import NoteEditor from '../Card/NoteEditor';
import SourcePanel from '../Source/SourcePanel';
import ExplainPanel from './ExplainPanel';
import { explainTextFor, nextExplainStep, type ExplainStep } from '../../lib/explainCard';
import { useNoteSource } from '../../hooks/useNoteSource';
import { answerHighlightTerms } from '../../lib/draftQuality';
import {
    FLAG_COLORS, becomesLeech, flagKey, nextFlag, nextLocalDayStartISO, patchQueueCard,
    removeFromQueue, restoreToQueue, triageRevert, type CardTriagePatch,
} from '../../lib/cardTriage';
import type { RatingLogEntry } from '../../lib/sessionRecap';
import {
    activeMinutes, goalFromQueue, goalProgress, isBreakDue, type SessionGoal,
} from '../../lib/focusSession';
import { useActiveStudyClock } from '../../hooks/useActiveStudyClock';
import { useFocusModeStore } from '../../stores/focusModeStore';
import { BreakBanner, BreakScreen, GoalPrompt, GoalRing } from './FocusSession';
import {
    insertRecheck, isConfidentMiss, removeRecheck, type Confidence, type RecheckMarked,
} from '../../lib/confidence';

import { Button, useToast } from '../UI';
import type { Rating, CardUpdate } from '../../lib/types';
import { DEFAULT_NOTE_TYPES } from '../../lib/types';
import type { CardWithNote } from '../../lib/queries';
import { renderAnkiTemplate } from '../../lib/mediaResolver';
import './StudySession.css';
import { shortcutKeys } from '../../lib/shortcuts';

/** Footer key label from the shared shortcut registry (SEKEL-164). */
const scKey = (id: string) => shortcutKeys(id)?.join(' ') ?? '';

/** A queue slot: a card, or a practice re-check of a confident miss (SEKEL-168). */
type QueueCard = RecheckMarked<CardWithNote>;

interface RateSnapshot {
    card: QueueCard;
    index: number;
    rating: Rating;
    durationMs: number;
    /** The review row written for this rating, deleted again on Undo. */
    reviewId: string | null;
    /** A practice grade wrote nothing, so its Undo only steps back. */
    practice: boolean;
    /** The pre-reveal confidence given for this card (SEKEL-168), restored on Undo. */
    confidence: Confidence | null;
    /** A confident miss queued a re-check; Undo takes it out again. */
    queuedRecheck: boolean;
}

/** A suspend / bury / flag, kept for Undo (key U or the toast's button). */
interface TriageSnapshot {
    card: CardWithNote;
    /** Queue slot the card was removed from (suspend / bury of the current card); null = not removed. */
    removedAt: number | null;
    /** What to write back to restore the card. */
    revert: CardTriagePatch;
}

/** Strips HTML for a one-line card preview. */
function previewText(html: string): string {
    return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
}

export interface StudyPlayerProps {
    /** Describes how the queue was assembled — drives reset key + focus chip. */
    source: StudySource;
    /** Heading shown in the top bar and post-session analytics (deck name or a cross-deck label). */
    title: string;
    /**
     * The live card queue from the wrapper's query. The player snapshots it
     * once per session (see `queue` below) and ignores later refetches.
     */
    cards: CardWithNote[];
    isLoading: boolean;
    /** True while the queue query is (re)fetching — the snapshot waits for fresh data. */
    isFetching: boolean;
    /** Re-fetch the queue (used by "Study again"); resolves once fresh data is in. */
    refetch: () => Promise<unknown>;
    /** Open a session row for this source; resolves to its id. */
    createSession: () => Promise<string>;
    /** Leave the player (deck → deck detail; cross-deck → study hub / dashboard). */
    onExit: () => void;
    /**
     * Cards graded as practice: the grade advances the session but writes no
     * review row and leaves the card's schedule untouched (the recap's misses
     * pass, for cards that aren't due again yet — SEKEL-161).
     */
    practiceCardIds?: ReadonlySet<string>;
    /** What kind of pass this is — tunes the recap's copy. */
    variant?: 'standard' | 'quick' | 'misses';
    /**
     * Recap "Keep going": continue with what's still due. Defaults to re-reading
     * this same source's queue (the old "Study again").
     */
    onKeepGoing?: () => void;
    /** Recap "Review your N misses": start a pass over these card ids. */
    onReviewMisses?: (cardIds: string[]) => void;
    /**
     * Offer "Today's goal: clear N reviews + M new" before the first card
     * (SEKEL-167) — today's cross-deck session, prefilled from its queue.
     */
    offerGoal?: boolean;
}

/**
 * The study session engine. Extracted from the old single-deck StudySession so
 * that both the per-deck wrapper and the cross-deck wrapper (SEKEL-137) share
 * one presentational + review-recording implementation. Everything source-
 * specific (which cards, which session row, where "back" goes) is injected;
 * the engine itself is queue-agnostic. Every deck is FSRS-scheduled, so every
 * card gets the four Again/Hard/Good/Easy grades (SEKEL-159).
 */

export default function StudyPlayer({
    source, title, cards: liveCards, isLoading, isFetching, refetch, createSession, onExit,
    practiceCardIds, variant = 'standard', onKeepGoing, onReviewMisses, offerGoal = false,
}: StudyPlayerProps) {
    const key = sourceKey(source);
    const showFocusChip = isFocusedSource(source);
    const userId = useAuthStore((s) => s.user?.id ?? '');
    const { data: examProfile } = useExamProfile();
    const examKey = examProfile?.exam_key;

    // A rating and its Undo each write the card + review row in one transaction.
    const recordReview = useRecordReview();
    const undoReview = useUndoReview();
    const completeSession = useCompleteSession();
    const cardTriage = useCardTriage();
    const isSaving = recordReview.isPending || undoReview.isPending;

    // ── Frozen queue ────────────────────────────────────────────────
    // The queue is captured once per session from fresh query data and never
    // replaced mid-session. Rating a card changes what the due-cards query
    // returns (the card is no longer due), and swapping that shorter list in
    // under `currentIndex` used to skip the next card.
    const [queue, setQueue] = useState<QueueCard[] | null>(null);
    const [awaitingFresh, setAwaitingFresh] = useState(false);
    const cards = useMemo<QueueCard[]>(() => queue ?? [], [queue]);
    const { t } = useTranslation();
    const { showToast } = useToast();
    const minimalStudyView = useUiPrefsStore((s) => s.minimalStudyView);
    const spaceGradesGood = useUiPrefsStore((s) => s.spaceGradesGood);
    const breakIntervalMinutes = useUiPrefsStore((s) => s.breakIntervalMinutes) ?? 0;
    // Optional pre-reveal "Sure / Unsure" (SEKEL-168). A tag, never a grade.
    const askConfidence = useUiPrefsStore((s) => s.askConfidence) ?? false;
    // "Why?" after a miss (SEKEL-171): an Again holds the answer on screen with
    // a Why? (Y) offer until Space / Continue. Default on.
    const explainAfterMiss = useUiPrefsStore((s) => s.explainAfterMiss) ?? true;
    // Focus mode (SEKEL-167): full screen, no sidebar, minimal chrome.
    const focusMode = useFocusModeStore((s) => s.active);
    const setFocusMode = useFocusModeStore((s) => s.setActive);
    const hideChrome = minimalStudyView || focusMode;
    // The user's desired retention (SEKEL-163) — the same value lib/fsrs schedules with.
    const targetRetentionPercent = Math.round(useUiPrefsStore((s) => s.desiredRetention) * 100);
    // SEKEL-170: scheduling with parameters fitted to this user's reviews.
    const fsrsPersonalized = useUiPrefsStore((s) => !!s.personalizedFsrs);

    const [currentIndex, setCurrentIndex] = useState(0);
    const [isRevealed, setIsRevealed] = useState(false);
    const [schedulingOptions, setSchedulingOptions] = useState<Record<Rating, CardUpdate> | null>(null);
    const [reviewedCount, setReviewedCount] = useState(0);
    const [againCount, setAgainCount] = useState(0);
    const [totalDurationMs, setTotalDurationMs] = useState(0);
    // Every grade in order (Undo pops the last) — the recap's raw material.
    const [ratingLog, setRatingLog] = useState<RatingLogEntry[]>([]);
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [showExitConfirm, setShowExitConfirm] = useState(false);
    const lastRatedRef = useRef<RateSnapshot | null>(null);
    // One in-flight/settled createSession() per session, shared by the start-up
    // effect and handleRate (createSession is a fresh closure each render, so we
    // can't lean on its identity). Cleared on failure so the next rating retries.
    const sessionPromiseRef = useRef<Promise<string> | null>(null);
    const createSessionRef = useRef(createSession);
    createSessionRef.current = createSession;
    // Set while a rating is being saved: blocks key auto-repeat / double presses
    // from writing two reviews for one card and skipping the next card.
    const ratingInFlightRef = useRef(false);

    // ── In-session triage (SEKEL-162) ───────────────────────────────
    // Edit / suspend / bury / flag the card without leaving the session. None
    // of these write a review row. Undo (U or the toast) reverts the latest
    // action, triage or rating — whichever came last.
    const [editingCard, setEditingCard] = useState<CardWithNote | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    // A card that just became a leech: the prompt offers to edit / suspend / keep it.
    const [leechCard, setLeechCard] = useState<CardWithNote | null>(null);
    const lastTriageRef = useRef<TriageSnapshot | null>(null);
    const lastActionRef = useRef<'rate' | 'triage' | null>(null);
    const triageInFlightRef = useRef(false);

    // Timer state
    const { profile } = useProfileStore();
    const maxSeconds = profile?.max_answer_seconds ?? 60;
    const showTimer = profile?.show_timer ?? true;
    const autoAdvance = profile?.auto_advance_on_timeout ?? false;
    const cardStartTimeRef = useRef<number>(Date.now());
    const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const [elapsedSeconds, setElapsedSeconds] = useState(0);
    // The answer is showing and the per-card time limit ran out: the rating
    // buttons pulse until the user grades. Timeouts never grade on their own.
    const [timeUp, setTimeUp] = useState(false);

    // ── Focus-session wrapper (SEKEL-167) ───────────────────────────
    // Session goal: optional, offered once before the first card.
    const [goal, setGoal] = useState<SessionGoal | null>(null);
    const [goalPromptOpen, setGoalPromptOpen] = useState(false);
    const goalOfferedRef = useRef(false);
    // Breaks: active study time (idle > 60 s and breaks excluded) drives a
    // banner between cards; a break pauses the clocks and freezes the queue.
    const clock = useActiveStudyClock();
    const breakSinceRef = useRef(0);
    const [breakBanner, setBreakBanner] = useState(false);
    const [breakStartedAt, setBreakStartedAt] = useState<number | null>(null);
    const breakStartedAtRef = useRef<number | null>(null);
    breakStartedAtRef.current = breakStartedAt;
    const onBreak = breakStartedAt !== null;
    const ratingZoneRef = useRef<HTMLDivElement | null>(null);

    // ── Confidence & hypercorrection (SEKEL-168) ────────────────────
    // The answer to "how sure are you?" for the card on screen (null = not
    // asked / Space revealed without choosing). A Sure card graded Again is
    // held on screen with its answer highlighted ("You were sure — look
    // closely") until the user continues, and a practice re-check of it is
    // queued a few cards later.
    const [confidence, setConfidence] = useState<Confidence | null>(null);
    // kind 'confident': a Sure card graded Again (the hypercorrection note);
    // kind 'miss': any other Again, held so "Why?" can be asked (SEKEL-171).
    const [correctionHold, setCorrectionHold] = useState<{ leech: CardWithNote | null; kind: 'confident' | 'miss' } | null>(null);
    const correctionHoldRef = useRef(correctionHold);
    correctionHoldRef.current = correctionHold;

    // ── "Why?" after a miss (SEKEL-171) ─────────────────────────────
    // Only during a miss hold: the learner has tried and seen the answer.
    // 0 = closed; 1 hint · 2 explanation · 3 source. Closes with the hold.
    const [explainStepState, setExplainStep] = useState<ExplainStep | 0>(0);
    // Derived, not just reset in an effect: the render that follows Continue
    // already shows the next card, and must not open (or call the AI for) it.
    const explainStep: ExplainStep | 0 = correctionHold ? explainStepState : 0;
    useEffect(() => { if (!correctionHold) setExplainStep(0); }, [correctionHold]);

    const currentCard: QueueCard | undefined = cards[currentIndex];
    const currentIsRecheck = !!currentCard?.recheck;
    const currentIsPractice = !!currentCard && (currentIsRecheck || !!practiceCardIds?.has(currentCard.id));
    const showConfidencePrompt = askConfidence && !!currentCard && !currentIsPractice && !isRevealed && !correctionHold;
    const isComplete = currentIndex >= cards.length && cards.length > 0;
    const isQueueLoading = queue === null;
    const isEmpty = queue !== null && queue.length === 0;

    // ── Yield data overlay ──────────────────────────────────────────
    const cardIds = useMemo(() => cards.map(c => c.id), [cards]);
    const { data: yieldScores } = useYieldScores(examKey, cardIds.length > 0 ? cardIds : undefined);
    const yieldMap = useMemo(() => {
        if (!yieldScores) return new Map<string, YieldScoreRow>();
        return new Map(yieldScores.map(s => [s.cardId, s]));
    }, [yieldScores]);
    const currentYield = currentCard ? yieldMap.get(currentCard.id) : undefined;

    useEffect(() => {
        setQueue(null);
        setAwaitingFresh(false);
        setCurrentIndex(0);
        setReviewedCount(0);
        setAgainCount(0);
        setTotalDurationMs(0);
        setRatingLog([]);
        setSessionId(null);
        sessionPromiseRef.current = null;
        lastRatedRef.current = null;
        lastTriageRef.current = null;
        lastActionRef.current = null;
        setEditingCard(null);
        setLeechCard(null);
        setMenuOpen(false);
        setGoal(null);
        setGoalPromptOpen(false);
        goalOfferedRef.current = false;
        setBreakBanner(false);
        setBreakStartedAt(null);
        setConfidence(null);
        setCorrectionHold(null);
        clock.reset();
        breakSinceRef.current = 0;
    }, [key]);

    // Snapshot the queue once the query has settled on fresh data. Waiting for
    // !isFetching matters: a cached list from an earlier session is stale (every
    // rating marks it so) and would still contain cards already reviewed.
    useEffect(() => {
        if (queue !== null || isLoading || isFetching || awaitingFresh) return;
        setQueue(liveCards);
    }, [queue, isLoading, isFetching, awaitingFresh, liveCards]);

    const ensureSession = useCallback((): Promise<string> => {
        if (!sessionPromiseRef.current) {
            const pending = createSessionRef.current().then((id) => {
                // Ignore a late result from a session that has since been reset.
                if (sessionPromiseRef.current === pending) setSessionId(id);
                return id;
            });
            pending.catch(() => {
                if (sessionPromiseRef.current === pending) sessionPromiseRef.current = null;
            });
            sessionPromiseRef.current = pending;
        }
        return sessionPromiseRef.current;
    }, []);

    useEffect(() => {
        // A practice-only pass writes no reviews, so it opens no session row.
        const hasRealCards = !!queue && queue.some((c) => !c.recheck && !practiceCardIds?.has(c.id));
        if (hasRealCards && userId) {
            ensureSession().catch(() => showToast(t('errors.session_create'), 'error'));
        }
    }, [queue, userId]);

    // Offer the session goal once the queue is in (today's session only).
    const realQueueCards = useMemo(
        () => (queue ?? []).filter((c) => !c.recheck && !practiceCardIds?.has(c.id)),
        [queue, practiceCardIds],
    );
    const suggestedGoal = useMemo(() => goalFromQueue(realQueueCards), [realQueueCards]);
    useEffect(() => {
        if (!offerGoal || goalOfferedRef.current || queue === null) return;
        goalOfferedRef.current = true;
        if (realQueueCards.length > 0 && reviewedCount === 0) setGoalPromptOpen(true);
    }, [offerGoal, queue, realQueueCards.length, reviewedCount]);
    const progress = useMemo(() => (goal ? goalProgress(goal, ratingLog) : null), [goal, ratingLog]);

    // Focus mode ends with the session (or when the player goes away).
    useEffect(() => () => setFocusMode(false), [setFocusMode]);

    // Toasts (Undo, triage) sit above the rating buttons and the footer
    // instead of covering the grades or the shortcut hints.
    useLayoutEffect(() => {
        const el = ratingZoneRef.current;
        const root = document.documentElement;
        if (!el) {
            root.style.removeProperty('--toast-offset-bottom');
            return;
        }
        const update = () => {
            const top = el.getBoundingClientRect().top;
            if (top > 0) root.style.setProperty('--toast-offset-bottom', `${Math.round(window.innerHeight - top + 12)}px`);
        };
        update();
        const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
        ro?.observe(el);
        window.addEventListener('resize', update);
        return () => {
            ro?.disconnect();
            window.removeEventListener('resize', update);
            root.style.removeProperty('--toast-offset-bottom');
        };
    }, [hideChrome, isComplete, isQueueLoading, isEmpty]);

    // Hold back study reminders while the player is open (main process scheduler).
    useEffect(() => {
        void window.electronAPI?.notify?.sessionActive?.(true)?.catch(() => { /* best effort */ });
        return () => {
            void window.electronAPI?.notify?.sessionActive?.(false)?.catch(() => { /* best effort */ });
        };
    }, []);

    // Fire threshold-shift notification once per session
    useEffect(() => {
        if (sessionId && userId && examProfile && isExamDateSet(examProfile.exam_date)) {
            window.electronAPI?.notify.thresholdShift(userId);
        }
    }, [sessionId]);

    useEffect(() => {
        if (currentCard) {
            const options = getSchedulingOptions(currentCard);
            setSchedulingOptions(options);
        }
    }, [currentCard]);

    // Safety net: clear the interval on unmount.
    useEffect(() => {
        return () => {
            if (timerIntervalRef.current) {
                clearInterval(timerIntervalRef.current);
                timerIntervalRef.current = null;
            }
        };
    }, []);

    // Timer lifecycle: reset and start on each new card
    useEffect(() => {
        if (!currentCard) return;
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
        cardStartTimeRef.current = Date.now();
        setElapsedSeconds(0);
        setTimeUp(false);
        timerIntervalRef.current = setInterval(() => {
            if (breakStartedAtRef.current !== null) return; // paused on a break
            const elapsed = Math.floor((Date.now() - cardStartTimeRef.current) / 1000);
            setElapsedSeconds(elapsed);
        }, 1000);
        return () => {
            if (timerIntervalRef.current) {
                clearInterval(timerIntervalRef.current);
                timerIntervalRef.current = null;
            }
        };
        // Keyed on the id: an in-session edit or flag swaps the card object
        // but is still the same card, so its timer keeps running.
    }, [currentCard?.id]);

    const handleReveal = useCallback(() => setIsRevealed(true), []);
    const handleUnreveal = useCallback(() => setIsRevealed(false), []);

    // Source link (SEKEL-165): after the reveal, an AI card generated from a
    // document can show the excerpt it came from (button or O).
    const currentSource = useNoteSource(currentCard?.note_id, isRevealed);
    const [sourceOpen, setSourceOpen] = useState(false);
    useEffect(() => { setSourceOpen(false); }, [currentCard?.id, isRevealed]);
    const leechSource = useNoteSource(leechCard?.note_id, !!leechCard);
    const [leechSourceOpen, setLeechSourceOpen] = useState(false);
    useEffect(() => { setLeechSourceOpen(false); }, [leechCard?.id]);
    const highlightTermsFor = useCallback((c: CardWithNote | null | undefined) => {
        const f = c?.note?.fields ?? {};
        const vals = Object.values(f);
        return answerHighlightTerms({
            front: String(f.Front ?? vals[0] ?? ''),
            back: String(f.Back ?? vals[1] ?? ''),
            format: c?.note?.format ?? null,
        });
    }, []);

    // Next card: hide the answer, clear the confidence, answer the goal prompt
    // (no goal) and the break banner ("Keep going") by studying on.
    const moveNext = useCallback(() => {
        setIsRevealed(false);
        setConfidence(null);
        setCurrentIndex((prev) => prev + 1);
        setGoalPromptOpen(false);
        setBreakBanner((shown) => {
            if (shown) breakSinceRef.current = clock.getActiveMs();
            return false;
        });
    }, [clock]);

    // "Continue" from the hypercorrection hold (Space / Enter / button).
    const continueFromCorrection = useCallback(() => {
        const hold = correctionHoldRef.current;
        if (!hold) return;
        setCorrectionHold(null);
        moveNext();
        if (hold.leech) setLeechCard(hold.leech);
    }, [moveNext]);

    const handleRate = useCallback(async (rating: Rating) => {
        if (!currentCard || !schedulingOptions || !userId) return;
        if (ratingInFlightRef.current || correctionHoldRef.current) return;
        ratingInFlightRef.current = true;
        const isRecheck = !!currentCard.recheck;
        const isPractice = isRecheck || !!practiceCardIds?.has(currentCard.id);
        // Confidence is only asked on real reviews; a re-check never records one.
        const cardConfidence = isPractice ? null : confidence;
        const confidentMiss = isConfidentMiss(cardConfidence, rating, isPractice);
        // A confident miss queues its re-check, so it is never the last card.
        const isLastCard = currentIndex + 1 >= cards.length && !confidentMiss;
        const durationMs = Math.min(Date.now() - cardStartTimeRef.current, maxSeconds * 1000);
        const logGrade = (practice: boolean) => {
            // A re-check is a quick practice look, not another review: it stays
            // out of the reviewed / again / time counters (the recap counts it apart).
            if (!isRecheck) {
                setReviewedCount((prev) => prev + 1);
                if (rating === 'again') setAgainCount((prev) => prev + 1);
                setTotalDurationMs((prev) => prev + durationMs);
            }
            setRatingLog((prev) => [...prev, {
                cardId: currentCard.id, deckId: currentCard.note.deck_id, rating, durationMs, practice,
                wasNew: currentCard.state === 'new',
                ...(isRecheck ? { recheck: true } : {}),
                ...(cardConfidence !== null ? { confidence: cardConfidence } : {}),
            }]);
        };
        if (isPractice) {
            // Practice: no review row, no card update — the schedule is untouched.
            lastRatedRef.current = {
                card: currentCard, index: currentIndex, rating, durationMs, reviewId: null, practice: true,
                confidence: null, queuedRecheck: false,
            };
            lastActionRef.current = 'rate';
            try {
                if (isLastCard && sessionPromiseRef.current) {
                    const id = await sessionPromiseRef.current;
                    await completeSession.mutateAsync(id);
                }
            } catch { /* the session row is bookkeeping; never block the pass on it */ }
            logGrade(true);
            // A practice miss still gets its "Why?" offer.
            if (rating === 'again' && explainAfterMiss) setCorrectionHold({ leech: null, kind: 'miss' });
            else moveNext();
            ratingInFlightRef.current = false;
            return;
        }
        try {
            // Every rating must land in a session so it counts toward stats, plan
            // progress and the new-card cap. If the session row failed to create
            // earlier, retry now rather than silently dropping reviews.
            let activeSessionId: string;
            try {
                activeSessionId = await ensureSession();
            } catch {
                showToast(t('errors.session_create'), 'error');
                return;
            }

            // Crossing the leech threshold marks the card in the same write.
            const leech = becomesLeech(currentCard, schedulingOptions[rating].lapses);
            const updates: CardUpdate = leech
                ? { ...schedulingOptions[rating], is_leech: 1 }
                : schedulingOptions[rating];

            const { review } = await recordReview.mutateAsync({
                cardId: currentCard.id,
                updates,
                review: {
                    user_id: userId,
                    card_id: currentCard.id,
                    rating,
                    session_id: activeSessionId,
                    // Per-card deck attribution — correct for cross-deck sessions where
                    // the session row only holds a representative deck.
                    deck_id: currentCard.note.deck_id,
                    review_index: reviewedCount + 1,
                    review_duration_ms: durationMs,
                    state_before: currentCard.state,
                    stability_before: currentCard.stability,
                    difficulty_before: currentCard.difficulty,
                    state_after: updates.state ?? currentCard.state,
                    stability_after: updates.stability ?? 0,
                    difficulty_after: updates.difficulty ?? 0,
                    scheduled_days: updates.scheduled_days ?? 0,
                    // Only when asked: absent keeps "not asked" apart from "unsure".
                    ...(cardConfidence !== null ? { confidence: cardConfidence } : {}),
                },
            });

            // A confident miss: re-test it a few cards from now, as practice
            // (FSRS already schedules the relearning; no second review row).
            if (confidentMiss) {
                const recheckCard = { ...currentCard, ...updates } as CardWithNote;
                setQueue((q) => insertRecheck(q ?? [], currentIndex, recheckCard).queue);
            }

            // Snapshot for single-level Undo (spec §8, key U).
            lastRatedRef.current = {
                card: currentCard, index: currentIndex, rating, durationMs, reviewId: review?.id ?? null, practice: false,
                confidence: cardConfidence, queuedRecheck: confidentMiss,
            };
            lastActionRef.current = 'rate';

            // Cheap, fire-and-forget: lets the main process count reviews and
            // fire a cloud snapshot once the 25-review threshold is crossed.
            void window.electronAPI?.cloudBackup?.requestCheck()?.catch(() => { /* best effort */ });

            if (isLastCard) {
                await completeSession.mutateAsync(activeSessionId);
                window.electronAPI?.notify.streak(userId);
            }

            logGrade(false);
            const leechCardNext = leech ? ({ ...currentCard, ...updates } as CardWithNote) : null;
            if (confidentMiss || (rating === 'again' && explainAfterMiss)) {
                // Hold the answer on screen until the user has looked at it
                // (and, for any miss, can ask "Why?").
                setCorrectionHold({ leech: leechCardNext, kind: confidentMiss ? 'confident' : 'miss' });
            } else {
                moveNext();
                if (leechCardNext) setLeechCard(leechCardNext);
            }
        } catch {
            showToast(t('errors.generic', { defaultValue: 'Something went wrong — please try again' }), 'error');
        } finally {
            ratingInFlightRef.current = false;
        }
    }, [currentCard, schedulingOptions, currentIndex, cards.length, maxSeconds, userId, reviewedCount, ensureSession, showToast, t,
        practiceCardIds, confidence, moveNext, explainAfterMiss]);

    // Sure / Unsure, then reveal: one keystroke (Q / W) or one click.
    const chooseConfidence = useCallback((value: Confidence) => {
        if (!currentCard || isRevealed || correctionHoldRef.current) return;
        setConfidence(value);
        setIsRevealed(true);
    }, [currentCard, isRevealed]);

    // ── Breaks (SEKEL-167) ──────────────────────────────────────────
    // Asked only when the next card comes up — never in the middle of a card.
    useEffect(() => {
        if (currentIndex === 0 || !cards[currentIndex] || isRevealed || onBreak || breakBanner) return;
        if (isBreakDue({ activeMs: clock.getActiveMs(), sinceActiveMs: breakSinceRef.current, intervalMinutes: breakIntervalMinutes })) {
            setBreakBanner(true);
        }
        // Only on advancing to a card: not on reveal / timer re-renders.
    }, [currentIndex]);

    const keepGoing = useCallback(() => {
        breakSinceRef.current = clock.getActiveMs();
        setBreakBanner(false);
    }, [clock]);

    const takeBreak = useCallback(() => {
        clock.pause();
        setBreakBanner(false);
        setMenuOpen(false);
        setSourceOpen(false);
        setBreakStartedAt(Date.now());
    }, [clock]);

    const resumeFromBreak = useCallback(() => {
        const startedAt = breakStartedAtRef.current;
        if (startedAt === null) return;
        // The card on screen didn't age during the break: its timer (and the
        // review's duration) skip the paused stretch.
        const pausedMs = Date.now() - startedAt;
        cardStartTimeRef.current += pausedMs;
        clock.resume();
        breakSinceRef.current = clock.getActiveMs();
        setBreakStartedAt(null);
    }, [clock]);

    // Goal met before the queue ran out: end here and see the recap.
    const wrapUp = useCallback(() => {
        if (reviewedCount === 0) return;
        // During a hypercorrection hold the card on screen is already graded.
        const end = correctionHoldRef.current ? currentIndex + 1 : currentIndex;
        setCorrectionHold(null);
        setQueue((q) => (q ?? []).slice(0, end));
        setCurrentIndex(end);
        setIsRevealed(false);
        setBreakBanner(false);
        if (sessionPromiseRef.current) {
            void sessionPromiseRef.current
                .then((id) => completeSession.mutateAsync(id))
                .catch(() => { /* bookkeeping only */ });
        }
    }, [reviewedCount, currentIndex, completeSession]);

    // Undo last rating (spec §8). Restores the previous card's pre-review FSRS
    // state from the local snapshot (scheduling writes absolute values, so this
    // is a clean revert) and steps the view back, revealed, for re-rating.
    const handleUndo = useCallback(async () => {
        const snap = lastRatedRef.current;
        if (!snap || isSaving || ratingInFlightRef.current) return;
        // Guard: the previous card must still occupy its slot.
        if (cards[snap.index]?.id !== snap.card.id) {
            showToast(t('study.undo_unavailable', { defaultValue: "Can't undo — the list changed" }), 'error');
            return;
        }
        const c = snap.card;
        const stepBack = () => {
            // A re-check grade never touched the counters (see logGrade).
            if (!snap.card.recheck) {
                setReviewedCount((p) => Math.max(0, p - 1));
                if (snap.rating === 'again') setAgainCount((p) => Math.max(0, p - 1));
                setTotalDurationMs((p) => Math.max(0, p - snap.durationMs));
            }
            setRatingLog((prev) => prev.slice(0, -1));
            // The undone confident miss takes its queued re-check with it.
            if (snap.queuedRecheck) setQueue((q) => removeRecheck(q ?? [], snap.index, c.id));
            setCorrectionHold(null);
            setConfidence(snap.confidence);
            setCurrentIndex(snap.index);
            setIsRevealed(true);
            lastRatedRef.current = null;
            lastActionRef.current = null;
            setLeechCard(null);
            showToast(t('study.undo_done', { defaultValue: 'Undid last rating' }), 'success');
        };
        if (snap.practice) {
            stepBack();
            return;
        }
        const revert: CardUpdate = {
            state: c.state,
            due: c.due,
            stability: c.stability,
            difficulty: c.difficulty,
            elapsed_days: c.elapsed_days,
            scheduled_days: c.scheduled_days,
            reps: c.reps,
            lapses: c.lapses,
            last_review: c.last_review,
            learning_steps: c.learning_steps ?? 0,
            is_leech: c.is_leech ? 1 : 0,
        };
        // Restores the card and removes the review row together, so an undone
        // rating doesn't linger in retention, lapse and plan-progress stats
        // (re-rating writes a new one).
        try {
            await undoReview.mutateAsync({ cardId: c.id, revert, reviewId: snap.reviewId, userId });
        } catch {
            showToast(t('errors.generic', { defaultValue: 'Something went wrong — please try again' }), 'error');
            return;
        }
        stepBack();
    }, [cards, isSaving, undoReview, userId, showToast, t]);

    // ── Triage: suspend / bury / flag (SEKEL-162) ───────────────────
    const undoTriage = useCallback(async () => {
        const snap = lastTriageRef.current;
        if (!snap || triageInFlightRef.current) return;
        // Only the latest action can be undone: once a later card was graded,
        // putting this one back would shuffle the slots under that rating.
        if (lastActionRef.current !== 'triage') {
            showToast(t('study.undo_unavailable', { defaultValue: "Can't undo — the list changed" }), 'error');
            return;
        }
        triageInFlightRef.current = true;
        try {
            await cardTriage.mutateAsync({ cardIds: [snap.card.id], patch: snap.revert });
        } catch {
            showToast(t('errors.generic', { defaultValue: 'Something went wrong — please try again' }), 'error');
            return;
        } finally {
            triageInFlightRef.current = false;
        }
        if (snap.removedAt !== null) {
            const at = snap.removedAt;
            setQueue((q) => restoreToQueue(q ?? [], at, snap.card));
            setCurrentIndex(at);
            setIsRevealed(false);
            setConfidence(null);
        } else {
            setQueue((q) => patchQueueCard(q ?? [], snap.card.id, snap.revert as Partial<CardWithNote>));
        }
        lastTriageRef.current = null;
        lastActionRef.current = lastRatedRef.current ? 'rate' : null;
        showToast(t('study.triage.restored', { defaultValue: 'Card restored' }), 'success');
    }, [cardTriage, showToast, t]);

    const applyTriage = useCallback(async (kind: 'suspend' | 'bury' | 'flag', target?: CardWithNote) => {
        const card = target ?? currentCard;
        if (!card || !userId || triageInFlightRef.current) return;
        // The hypercorrection hold shows a graded card: nothing to set aside until Continue.
        if (!target && correctionHoldRef.current) return;
        const patch: CardTriagePatch = kind === 'suspend'
            ? { suspended: 1 }
            : kind === 'bury'
                ? { buried_until: nextLocalDayStartISO() }
                : { flag: nextFlag(card.flag) };
        const revert = triageRevert(card, patch);
        triageInFlightRef.current = true;
        try {
            await cardTriage.mutateAsync({ cardIds: [card.id], patch });
        } catch {
            showToast(t('errors.generic', { defaultValue: 'Something went wrong — please try again' }), 'error');
            return;
        } finally {
            triageInFlightRef.current = false;
        }
        // Suspending / burying the card on screen takes it out of the session;
        // the next card slides into its slot. (A leech suspended from its prompt
        // was already graded, so its slot stays.)
        const removedAt = kind !== 'flag' && card.id === currentCard?.id ? currentIndex : null;
        if (removedAt !== null) {
            const remaining = cards.length - 1;
            setQueue((q) => removeFromQueue(q ?? [], removedAt));
            setIsRevealed(false);
            setConfidence(null);
            // Set aside the last card of a session that had grades: close it out.
            if (removedAt >= remaining && remaining > 0 && sessionPromiseRef.current) {
                void sessionPromiseRef.current
                    .then((id) => completeSession.mutateAsync(id))
                    .catch(() => { /* bookkeeping only */ });
            }
        } else {
            setQueue((q) => patchQueueCard(q ?? [], card.id, patch as Partial<CardWithNote>));
        }
        lastTriageRef.current = { card, removedAt, revert };
        lastActionRef.current = 'triage';

        let message: string;
        if (kind === 'suspend') {
            message = t('study.triage.suspended_toast', { defaultValue: "Suspended — it won't come back until you unsuspend it" });
        } else if (kind === 'bury') {
            message = t('study.triage.buried_toast', { defaultValue: 'Buried until tomorrow' });
        } else {
            const color = flagKey(patch.flag);
            message = color
                ? t('study.triage.flagged_toast', { defaultValue: 'Flagged {{color}}', color: t(`study.triage.flags.${color}`) })
                : t('study.triage.flag_cleared_toast', { defaultValue: 'Flag cleared' });
        }
        showToast(message, 'success', {
            action: { label: t('study.triage.undo', { defaultValue: 'Undo' }), onClick: () => { void undoTriage(); } },
        });
    }, [currentCard, currentIndex, cards.length, userId, cardTriage, completeSession, showToast, t, undoTriage]);

    const openEditor = useCallback((target?: CardWithNote) => {
        const card = target ?? currentCard;
        if (!card) return;
        setMenuOpen(false);
        setLeechCard(null);
        setEditingCard(card);
    }, [currentCard]);

    const handleCardAction = useCallback((action: CardAction) => {
        if (action === 'edit') openEditor();
        else void applyTriage(action);
    }, [openEditor, applyTriage]);

    // The edit landed: every queued card of that note shows the new text, in place.
    const handleNoteSaved = useCallback((noteId: string, fields: Record<string, string>) => {
        setQueue((q) => (q ?? []).map((c) => (c.note_id === noteId ? { ...c, note: { ...c.note, fields } } : c)));
        showToast(t('study.triage.edit_saved', { defaultValue: 'Card updated' }), 'success');
    }, [showToast, t]);

    const requestExit = useCallback(() => {
        if (reviewedCount > 0 || isRevealed) setShowExitConfirm(true);
        else onExit();
    }, [reviewedCount, isRevealed, onExit]);

    // ── Consolidated study keyboard map (spec §8) ────────────────────
    useEffect(() => {
        // Once the session is over (analytics screen) the study keys are inert —
        // e.g. U must not pull the user back into a completed session. A leech
        // prompt / edit drawer over the recap still takes its own keys.
        if (isComplete && !leechCard && !editingCard) return;
        const onKeyDown = (e: KeyboardEvent) => {
            // The edit drawer owns the keyboard (its rich-text editor is a
            // contenteditable, and Esc closes the drawer, not the session).
            // The break screen takes its own keys (Enter / Space / Esc resume).
            if (editingCard || breakStartedAtRef.current !== null) return;
            const tag = document.activeElement?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            const plainKey = !e.ctrlKey && !e.metaKey && !e.altKey;

            // The leech prompt is modal: E edit, S suspend, K / Enter / Esc keep.
            if (leechCard) {
                const k = e.key.toLowerCase();
                if (k === 'o' && plainKey && leechSource) { e.preventDefault(); setLeechSourceOpen((v) => !v); }
                else if (k === 'e' && plainKey) { e.preventDefault(); openEditor(leechCard); }
                else if (k === 's' && plainKey) { e.preventDefault(); setLeechCard(null); void applyTriage('suspend', leechCard); }
                else if (k === 'k' || e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); setLeechCard(null); }
                return;
            }
            if (menuOpen && e.key === 'Escape') {
                e.preventDefault();
                setMenuOpen(false);
                return;
            }
            if (sourceOpen && e.key === 'Escape') {
                e.preventDefault();
                setSourceOpen(false);
                return;
            }
            if (explainStep && e.key === 'Escape') {
                e.preventDefault();
                setExplainStep(0);
                return;
            }
            // Esc leaves focus mode before it leaves the session.
            if (focusMode && e.key === 'Escape') {
                e.preventDefault();
                setFocusMode(false);
                return;
            }
            // Hypercorrection hold (SEKEL-168): the graded answer stays up until
            // Space / Enter continues. Undo, source, Why?, focus and Esc still
            // work; grading and triage wait.
            if (correctionHoldRef.current) {
                if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    if (!e.repeat) continueFromCorrection();
                    return;
                }
                if (!['u', 'U', 'o', 'O', 'y', 'Y', 'z', 'Z', 'Escape'].includes(e.key)) return;
            }

            switch (e.key) {
                case 'y': case 'Y':
                    // "Why?" (SEKEL-171): only after a miss, so never before the
                    // reveal. Opens at the hint, then one step further per press.
                    if (!plainKey || e.repeat || !correctionHoldRef.current) return;
                    e.preventDefault();
                    setExplainStep((s) => nextExplainStep(s, !!currentSource?.source_excerpt));
                    break;
                case 'q': case 'Q': case 'w': case 'W':
                    // Sure (W) / Unsure (Q), then reveal — only when asked.
                    if (!plainKey || e.repeat || !showConfidencePrompt) return;
                    e.preventDefault();
                    chooseConfidence(e.key.toLowerCase() === 'w' ? 1 : 0);
                    break;
                case ' ':
                    e.preventDefault();
                    if (!isRevealed) {
                        // A held Space auto-repeats: reveal only, never grade too.
                        if (!e.repeat) handleReveal();
                    } else if (spaceGradesGood) {
                        // Anki parity: Space again grades Good.
                        if (e.repeat || ratingInFlightRef.current || !schedulingOptions) return;
                        handleRate('good');
                    } else if (!e.repeat) {
                        handleUnreveal();
                    }
                    break;
                case '1': case '2': case '3': case '4': {
                    if (!isRevealed || !schedulingOptions) return;
                    e.preventDefault();
                    // A held key auto-repeats; never let one press rate twice.
                    if (e.repeat || ratingInFlightRef.current) return;
                    const map: Record<string, Rating> = { '1': 'again', '2': 'hard', '3': 'good', '4': 'easy' };
                    handleRate(map[e.key]);
                    break;
                }
                case 'u': case 'U':
                    if (!plainKey) return;
                    e.preventDefault();
                    // Undo whatever came last: a suspend / bury / flag, or a rating.
                    if (lastActionRef.current === 'triage') void undoTriage();
                    else handleUndo();
                    break;
                case 'e': case 'E':
                    if (!plainKey || e.repeat) return;
                    e.preventDefault();
                    openEditor();
                    break;
                case 's': case 'S':
                    if (!plainKey || e.repeat) return;
                    e.preventDefault();
                    setMenuOpen(false);
                    void applyTriage('suspend');
                    break;
                case 'b': case 'B':
                    if (!plainKey || e.repeat) return;
                    e.preventDefault();
                    setMenuOpen(false);
                    void applyTriage('bury');
                    break;
                case 'f': case 'F':
                    if (!plainKey || e.repeat) return;
                    e.preventDefault();
                    setMenuOpen(false);
                    void applyTriage('flag');
                    break;
                case 'o': case 'O':
                    if (!plainKey || e.repeat || !isRevealed || !currentSource) return;
                    e.preventDefault();
                    setSourceOpen((v) => !v);
                    break;
                case 'z': case 'Z':
                    if (!plainKey || e.repeat) return;
                    e.preventDefault();
                    setFocusMode(!focusMode);
                    break;
                case 'Escape':
                    e.preventDefault();
                    requestExit();
                    break;
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [isComplete, isRevealed, spaceGradesGood, schedulingOptions, handleReveal, handleUnreveal, handleRate, handleUndo, requestExit,
        editingCard, leechCard, menuOpen, openEditor, applyTriage, undoTriage, sourceOpen, currentSource, leechSource,
        focusMode, setFocusMode, showConfidencePrompt, chooseConfidence, continueFromCorrection, explainStep]);

    // Timeout: flip a card whose question is still showing. Once the answer is
    // showing, only the user grades it (the timer must not feed the scheduler
    // a rating it didn't get), so the buttons pulse and we wait.
    useEffect(() => {
        if (!autoAdvance || elapsedSeconds < maxSeconds) return;
        if (isSaving || !currentCard || timeUp || onBreak || correctionHold) return;
        if (!isRevealed) {
            handleReveal();
            cardStartTimeRef.current = Date.now();
            setElapsedSeconds(0);
            showToast(t('study.timer.auto_flipped'), 'success');
        } else {
            setTimeUp(true);
            showToast(t('study.timer.grade_when_ready'), 'success');
        }
    }, [elapsedSeconds, maxSeconds, autoAdvance, isRevealed, isSaving, currentCard, timeUp]);

    const handleStudyAgain = () => {
        setSessionId(null);
        sessionPromiseRef.current = null;
        // Drop the finished queue and take a fresh snapshot once the refetch lands.
        setQueue(null);
        setAwaitingFresh(true);
        void refetch().finally(() => setAwaitingFresh(false));
        setCurrentIndex(0);
        setReviewedCount(0);
        setAgainCount(0);
        setTotalDurationMs(0);
        setRatingLog([]);
        setIsRevealed(false);
        setConfidence(null);
        setCorrectionHold(null);
        setElapsedSeconds(0);
        setTimeUp(false);
        lastRatedRef.current = null;
        cardStartTimeRef.current = Date.now();
        setGoal(null);
        setGoalPromptOpen(false);
        setBreakBanner(false);
        clock.reset();
        breakSinceRef.current = 0;
    };

    const renderCardContent = (template: string, fields: Record<string, string>) => {
        let content = template;
        Object.entries(fields).forEach(([key, value]) => {
            content = content.replace(new RegExp(`{{${key}}}`, 'g'), value);
        });
        content = content.replace(/\{\{(?!c\d+::)[^}]+\}\}/g, '');
        return content;
    };

    // Leech prompt + edit drawer render over the card and over the recap (a
    // leech can be the session's last card).
    const triageOverlays = (
        <>
            {leechCard && !editingCard && (
                <div className="study-exit-confirm study-leech" role="dialog" aria-modal="true" data-testid="leech-prompt">
                    <div className="study-exit-confirm__panel study-leech__panel">
                        <p className="study-exit-confirm__title">
                            {t('study.triage.leech_title', { defaultValue: 'This card keeps slipping' })}
                        </p>
                        <p className="study-exit-confirm__body">
                            {t('study.triage.leech_body', {
                                defaultValue: "You've forgotten it {{count}} times. Rewrite it, split it into smaller cards, or suspend it for now?",
                                count: leechCard.lapses,
                            })}
                        </p>
                        <p className="study-leech__preview">{previewText(String(Object.values(leechCard.note?.fields ?? {})[0] ?? ''))}</p>
                        {leechSource && (
                            <div className="study-leech__source">
                                <button
                                    type="button"
                                    className="study-source-btn"
                                    onClick={() => setLeechSourceOpen((v) => !v)}
                                    aria-expanded={leechSourceOpen}
                                    data-testid="leech-source-btn"
                                >
                                    <FileText size={12} /> {leechSourceOpen ? t('source.hide') : t('source.show')} <span className="kbd">O</span>
                                </button>
                                {leechSourceOpen && (
                                    <SourcePanel
                                        variant="inline"
                                        docName={leechSource.source_doc_name}
                                        sourceRef={leechSource.source_ref}
                                        excerpt={leechSource.source_excerpt}
                                        terms={highlightTermsFor(leechCard)}
                                    />
                                )}
                            </div>
                        )}
                        <div className="study-exit-confirm__actions">
                            <Button variant="ghost" onClick={() => setLeechCard(null)}>
                                {t('study.triage.leech_keep', { defaultValue: 'Keep' })} <span className="kbd">K</span>
                            </Button>
                            <Button variant="secondary" onClick={() => { const c = leechCard; setLeechCard(null); void applyTriage('suspend', c); }}>
                                {t('study.triage.suspend', { defaultValue: 'Suspend' })} <span className="kbd">S</span>
                            </Button>
                            <Button variant="primary" onClick={() => openEditor(leechCard)}>
                                {t('study.triage.leech_edit', { defaultValue: 'Edit' })} <span className="kbd">E</span>
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            {editingCard && (
                <NoteEditor
                    deckId={editingCard.note.deck_id}
                    userId={userId}
                    noteTypeId={editingCard.note.note_type?.id ?? ''}
                    editingNote={editingCard.note}
                    onSaved={(fields) => handleNoteSaved(editingCard.note_id, fields)}
                    onClose={() => setEditingCard(null)}
                />
            )}
        </>
    );

    if (isQueueLoading) {
        return (
            <div className="study-session" data-testid="study-session">
                <div className="loading">{t('decks.loading')}</div>
            </div>
        );
    }

    if (isEmpty) {
        return (
            <div className="study-session" data-testid="study-session">
                <div className="study-topbar">
                    <Button variant="ghost" onClick={onExit} icon={<ArrowLeft size={16} />}>
                        {t('common.back')}
                    </Button>
                </div>
                <div className="empty-v2" data-testid="no-cards-due">
                    <CheckCircle2 size={34} style={{ color: 'var(--teal)' }} />
                    <p className="empty-v2__line">{t('study.session_complete')}</p>
                    <Button variant="primary" onClick={onExit}>{t('study.back_to_decks')}</Button>
                </div>
            </div>
        );
    }

    if (isComplete) {
        // sessionId may be null: a practice-only pass opens no session row (and
        // a failed create is retried per rating, so it rarely stays null).
        return (
            <>
                <SessionRecap
                    source={source}
                    title={title}
                    variant={variant}
                    sessionId={sessionId}
                    log={ratingLog}
                    onDone={onExit}
                    onKeepGoing={onKeepGoing ?? handleStudyAgain}
                    onReviewMisses={onReviewMisses}
                    goal={goal}
                    goalProgress={progress}
                />
                {triageOverlays}
            </>
        );
    }

    const noteType = currentCard?.note?.note_type;
    const templateIndex = currentCard?.template_index ?? 0;
    const fields = currentCard?.note?.fields ?? {};

    const resolvedTemplate = (() => {
        if (noteType?.name === 'Image Occlusion') {
            const canonical = DEFAULT_NOTE_TYPES.find(nt => nt.name === 'Image Occlusion');
            return canonical?.card_templates?.[templateIndex] ?? noteType?.card_templates?.[templateIndex];
        }
        return noteType?.card_templates?.[templateIndex];
    })();

    const isAnkiCard = noteType?.anki_id != null;

    const frontContent = resolvedTemplate
        ? (isAnkiCard
            ? renderAnkiTemplate(resolvedTemplate.front_template, fields, userId)
            : renderCardContent(resolvedTemplate.front_template, fields))
        : t('study.no_template');
    const backContent = resolvedTemplate
        ? (isAnkiCard
            ? renderAnkiTemplate(resolvedTemplate.back_template, fields, userId, frontContent)
            : renderCardContent(resolvedTemplate.back_template, fields))
        : t('study.no_template');

    // Share of this session's cards not rated Again: same-session accuracy,
    // not long-term retention (most cards were seen minutes ago, if at all).
    const sessionAccuracy = reviewedCount > 0
        ? Math.round(((reviewedCount - againCount) / reviewedCount) * 100)
        : null;
    const avgSeconds = reviewedCount > 0 ? Math.round(totalDurationMs / reviewedCount / 1000) : null;
    const progressPct = cards.length > 0 ? ((currentIndex) / cards.length) * 100 : 0;
    const yieldScore = currentYield?.yieldScore ?? null;
    const currentFlag = flagKey(currentCard?.flag);
    const isHighYield = currentYield?.yieldLevel === 'high';
    const isConfidentHold = correctionHold?.kind === 'confident';
    // What "Why?" explains: the card as the learner saw it.
    const explainText = explainStep && currentCard ? explainTextFor(frontContent, backContent) : null;
    const whyButton = correctionHold && (
        <button
            type="button"
            className="study-why-btn"
            onClick={() => setExplainStep((s) => (s ? 0 : 1))}
            aria-expanded={!!explainStep}
            data-testid="why-btn"
            title={t('explain.why_tip')}
        >
            <Lightbulb size={14} aria-hidden="true" /> {t('explain.why')} <span className="kbd">{scKey('explain')}</span>
        </button>
    );

    return (
        <div className="study-session" data-testid="study-session">
            {/* Top bar (spec §7.2) */}
            <div className="study-topbar">
                <button className="study-back" onClick={requestExit} data-testid="back-btn" aria-label={t('common.back')}>
                    <ArrowLeft size={16} />
                </button>
                <div className="study-breadcrumb">
                    <span className="study-deck-name">{title}</span>
                    <span className="study-session-line">
                        {t('study.review_session_of', {
                            defaultValue: 'Review session · {{current}} of {{total}} due',
                            current: currentIndex + 1,
                            total: cards.length,
                        })}
                    </span>
                </div>
                <div className="study-topbar__right">
                    {progress && (
                        <GoalRing
                            progress={progress}
                            onWrapUp={progress.met && currentIndex < cards.length ? wrapUp : undefined}
                        />
                    )}
                    {focusMode && (
                        <span className="focus-mode-hint" data-testid="focus-mode-hint">
                            {t('focus.mode.hint', { key: scKey('focusMode'), esc: scKey('exit') })}
                        </span>
                    )}
                    {!hideChrome && (<>
                        <StudyTimer elapsedSeconds={elapsedSeconds} maxSeconds={maxSeconds} visible={showTimer} />
                        <span
                            className="chip chip-neutral"
                            data-testid="fsrs-chip"
                            data-personalized={fsrsPersonalized || undefined}
                            title={fsrsPersonalized
                                ? t('study.fsrs_target_personalized_tooltip', {
                                    defaultValue: 'FSRS, with parameters fitted to your own reviews, schedules each card for a {{percent}}% chance you remember it when it comes due.',
                                    percent: targetRetentionPercent,
                                })
                                : t('study.fsrs_target_tooltip', {
                                    defaultValue: 'FSRS schedules each card for a {{percent}}% chance you remember it when it comes due.',
                                    percent: targetRetentionPercent,
                                })}
                        >
                            {fsrsPersonalized
                                ? t('study.fsrs_target_personalized', { defaultValue: 'FSRS · personalized · {{percent}}% target', percent: targetRetentionPercent })
                                : t('study.fsrs_target', { defaultValue: 'FSRS · {{percent}}% target', percent: targetRetentionPercent })}
                        </span>
                        {showFocusChip && (
                            <span className="chip chip-teal" title={t('study.focus_mode_no_limits_tooltip')}>
                                {t('study.focus_mode_chip')}
                            </span>
                        )}
                    </>)}
                </div>
            </div>
            <div className="study-progress"><span style={{ width: `${progressPct}%` }} /></div>

            {/* Card + metadata */}
            <div className={`study-content${explainStep ? ' study-content--with-explain' : ''}`}>
                <div className="study-card-col">
                    {goalPromptOpen && (
                        <GoalPrompt
                            suggested={suggestedGoal}
                            onSet={(g) => {
                                setGoalPromptOpen(false);
                                setGoal(g.reviews + g.newCards > 0 ? g : null);
                            }}
                            onDismiss={() => setGoalPromptOpen(false)}
                        />
                    )}
                    {breakBanner && (
                        <BreakBanner
                            minutes={activeMinutes(clock.getActiveMs() - breakSinceRef.current)}
                            onTakeBreak={takeBreak}
                            onKeepGoing={keepGoing}
                        />
                    )}
                    <div className="study-meta-chips">
                        {currentIsRecheck ? (
                            <span
                                className="chip chip-amber"
                                data-testid="recheck-chip"
                                title={t('confidence.recheck_tooltip')}
                            >
                                <Eye size={12} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                                {t('confidence.recheck_chip')}
                            </span>
                        ) : currentIsPractice && (
                            <span
                                className="chip chip-neutral"
                                data-testid="practice-chip"
                                title={t('recap.practice_tooltip')}
                            >
                                {t('recap.practice_chip')}
                            </span>
                        )}
                        {isRevealed && confidence !== null && !currentIsPractice && (
                            <span className="chip chip-neutral" data-testid="confidence-chip">
                                {confidence === 1 ? t('confidence.you_said_sure') : t('confidence.you_said_unsure')}
                            </span>
                        )}
                        {yieldScore != null && (
                            <span className={isHighYield ? 'chip chip-solid-teal' : 'chip chip-amber'}>
                                {t('study.high_yield', { defaultValue: 'HIGH YIELD' })} · {yieldScore}
                            </span>
                        )}
                        {currentYield?.systemKey && (
                            <span className="chip chip-neutral">
                                {t('study.blueprint', { defaultValue: 'Blueprint' })}: {currentYield.systemKey}
                            </span>
                        )}
                        {currentFlag && (
                            <span className="chip chip-neutral" data-testid="flag-chip">
                                <Flag size={12} style={{ color: FLAG_COLORS[currentFlag], marginRight: 4, verticalAlign: '-1px' }} />
                                {t(`study.triage.flags.${currentFlag}`)}
                            </span>
                        )}
                        {!!currentCard?.is_leech && (
                            <span
                                className="chip chip-rose"
                                data-testid="leech-chip"
                                title={t('study.triage.leech_tooltip', { defaultValue: 'You have forgotten this card many times. Consider rewriting or suspending it.' })}
                            >
                                {t('study.triage.leech_chip', { defaultValue: 'Leech' })}
                            </span>
                        )}
                        {isRevealed && currentSource && (
                            <div className="study-source-anchor">
                                <button
                                    type="button"
                                    className="study-source-btn"
                                    onClick={() => setSourceOpen((v) => !v)}
                                    aria-expanded={sourceOpen}
                                    aria-haspopup="dialog"
                                    data-testid="source-btn"
                                    title={t('source.open_tip')}
                                >
                                    <FileText size={12} /> {t('source.button')} <span className="kbd">{scKey('source')}</span>
                                </button>
                                {sourceOpen && (
                                    <SourcePanel
                                        docName={currentSource.source_doc_name}
                                        sourceRef={currentSource.source_ref}
                                        excerpt={currentSource.source_excerpt}
                                        terms={highlightTermsFor(currentCard)}
                                        onClose={() => setSourceOpen(false)}
                                    />
                                )}
                            </div>
                        )}
                        <CardActionsMenu
                            open={menuOpen}
                            onOpenChange={setMenuOpen}
                            onAction={handleCardAction}
                            flag={currentCard?.flag ?? 0}
                            disabled={!currentCard}
                        />
                    </div>

                    <div
                        className={`study-card-surface${isConfidentHold ? ' study-card-surface--hypercorrect' : ''}`}
                        role="button"
                        tabIndex={0}
                        aria-label={isRevealed ? t('study.tap_to_flip') : t('study.show_answer')}
                        data-testid="card-surface"
                        onClick={() => { if (correctionHold) return; if (!isRevealed) handleReveal(); else handleUnreveal(); }}
                        onKeyDown={(e) => {
                            // The document listener continues a hypercorrection hold on Enter.
                            if (e.key === 'Enter' && !correctionHold) { if (!isRevealed) handleReveal(); else handleUnreveal(); }
                        }}
                    >
                        {/* No forced mode — CardViewer honors the user's card-style,
                            flip-animation, and card-size settings (spec §7.2's stacked
                            reveal is the card_style=off default). */}
                        <CardViewer
                            front={frontContent}
                            back={backContent}
                            isRevealed={isRevealed}
                            onReveal={handleReveal}
                            onUnreveal={handleUnreveal}
                            format={currentCard?.note?.format ?? null}
                        />
                    </div>

                    {/* Pre-reveal confidence (SEKEL-168): optional tag, never a grade. */}
                    {showConfidencePrompt && (
                        <div className="study-confidence" role="group" aria-label={t('confidence.prompt')} data-testid="confidence-prompt">
                            <span className="study-confidence__label">{t('confidence.prompt')}</span>
                            <button
                                type="button"
                                className="study-confidence__btn"
                                onClick={() => chooseConfidence(0)}
                                data-testid="confidence-unsure"
                            >
                                {t('confidence.unsure')} <span className="kbd">{scKey('confidenceUnsure')}</span>
                            </button>
                            <button
                                type="button"
                                className="study-confidence__btn study-confidence__btn--sure"
                                onClick={() => chooseConfidence(1)}
                                data-testid="confidence-sure"
                            >
                                {t('confidence.sure')} <span className="kbd">{scKey('confidenceSure')}</span>
                            </button>
                            <span className="study-confidence__skip">
                                {t('confidence.skip_hint', { key: scKey('reveal') })}
                            </span>
                        </div>
                    )}
                    {/* Hypercorrection: a confident miss is the error most worth a closer look. */}
                    {isConfidentHold && (
                        <div className="study-hypercorrection" role="status" data-testid="hypercorrection-note">
                            <p className="study-hypercorrection__text">
                                <strong>{t('confidence.hyper_title')}</strong> {t('confidence.hyper_body')}
                            </p>
                            {whyButton}
                            <Button variant="secondary" onClick={continueFromCorrection}>
                                {t('confidence.hyper_continue')} <span className="kbd">{scKey('reveal')}</span>
                            </Button>
                        </div>
                    )}
                    {/* "Why?" after a miss (SEKEL-171): help is offered, never forced. */}
                    {correctionHold?.kind === 'miss' && (
                        <div className="study-miss-note" role="status" data-testid="miss-note">
                            <p className="study-miss-note__text">{t('explain.miss_note')}</p>
                            {whyButton}
                            <Button variant="secondary" onClick={continueFromCorrection}>
                                {t('confidence.hyper_continue')} <span className="kbd">{scKey('reveal')}</span>
                            </Button>
                        </div>
                    )}

                </div>
            </div>

            {/* Rating row — always visible, disabled pre-reveal (zero shift, spec §7.2) */}
            <div className="rating-zone" ref={ratingZoneRef} data-testid="rating-zone">
                <RatingButtons
                    options={schedulingOptions}
                    onRate={handleRate}
                    isLoading={isSaving}
                    disabled={!isRevealed || !!correctionHold}
                    timeUp={timeUp && isRevealed && !correctionHold}
                />
            </div>

            {/* Session footer + shortcut hints (hidden in minimal study view) */}
            {!hideChrome && (
                <div className="study-footer" data-testid="study-footer">
                    <div className="study-stats">
                        <span><em>{reviewedCount}</em> {t('study.footer.reviewed', { defaultValue: 'reviewed' })}</span>
                        <span className="study-stat--secondary"><em>{againCount}</em> {t('study.footer.again', { defaultValue: 'again' })}</span>
                        <span className="study-stat--secondary"><em>{avgSeconds != null ? `${avgSeconds}s` : '—'}</em> {t('study.footer.avg_time', { defaultValue: 'avg' })}</span>
                        <span
                            data-testid="session-accuracy"
                            title={t('study.footer.accuracy_tooltip', {
                                defaultValue: "Cards in this session you didn't rate Again. Same-session accuracy, not long-term retention.",
                            })}
                        >
                            <em>{sessionAccuracy != null ? `${sessionAccuracy}%` : '—'}</em> {t('study.footer.accuracy', { defaultValue: 'session accuracy' })}
                        </span>
                    </div>
                    <div className="study-shortcuts">
                        <span data-testid="space-hint">
                            <span className="kbd">{scKey('reveal')}</span>{' '}
                            {spaceGradesGood
                                ? t('study.sc_reveal_good', { defaultValue: 'reveal, then Good' })
                                : t('study.sc_reveal', { defaultValue: 'reveal' })}
                        </span>
                        {askConfidence && (
                            <span data-testid="confidence-hint">
                                <span className="kbd">{scKey('confidenceUnsure')}</span>/<span className="kbd">{scKey('confidenceSure')}</span>{' '}
                                {t('confidence.sc_hint')}
                            </span>
                        )}
                        {/* Essentials only (SEKEL-167); edit / triage / source / focus live in the ? sheet. */}
                        <span><span className="kbd">{scKey('rateAgain')}–{scKey('rateEasy')}</span> {t('study.sc_rate', { defaultValue: 'rate' })}</span>
                        <span><span className="kbd">{scKey('undo')}</span> {t('study.sc_undo', { defaultValue: 'undo' })}</span>
                        <span><span className="kbd">{scKey('exit')}</span> {t('study.sc_exit', { defaultValue: 'exit' })}</span>
                        <span data-testid="all-shortcuts-hint"><span className="kbd">{scKey('cheatSheet')}</span> {t('study.sc_all', { defaultValue: 'all shortcuts' })}</span>
                    </div>
                </div>
            )}

            {explainStep && currentCard && explainText ? (
                <ExplainPanel
                    noteId={currentCard.note_id}
                    question={explainText.question}
                    answer={explainText.answer}
                    source={currentSource}
                    terms={highlightTermsFor(currentCard)}
                    step={explainStep}
                    onStep={setExplainStep}
                    onClose={() => setExplainStep(0)}
                />
            ) : null}

            {triageOverlays}

            {onBreak && breakStartedAt !== null && (
                <BreakScreen
                    startedAt={breakStartedAt}
                    cardsLeft={Math.max(0, cards.length - currentIndex)}
                    onResume={resumeFromBreak}
                />
            )}

            {showExitConfirm && (
                <div className="study-exit-confirm" role="dialog" aria-modal="true">
                    <div className="study-exit-confirm__panel">
                        <p className="study-exit-confirm__title">{t('study.exit_title', { defaultValue: 'Exit session?' })}</p>
                        <p className="study-exit-confirm__body">{t('study.exit_body', { defaultValue: 'Your progress is kept.' })}</p>
                        <div className="study-exit-confirm__actions">
                            <Button variant="ghost" onClick={() => setShowExitConfirm(false)}>
                                {t('study.keep_studying', { defaultValue: 'Keep studying' })}
                            </Button>
                            <Button variant="primary" onClick={onExit}>
                                {t('study.exit', { defaultValue: 'Exit' })}
                            </Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
