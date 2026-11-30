/**
 * Client-bound shim — wraps window.electronAPI.db IPC calls so callers
 * don't need to import or use IPC directly. No other file needs to change its imports.
 */

import type {
    DeckInsert, DeckUpdate,
    NoteInsert, NoteUpdate,
    NoteTypeInsert,
    CardInsert, Card,
    InsertReviewParams,
    DateRangeDays,
} from '@sekel/db';
import type { PlanNewScope } from './types';

// ── Re-export types (consumed by hooks and components) ──────────────────────
export type {
    DeckStats,
    CardWithNote,
    InsertReviewParams,
    ReviewDayCount,
    TodaySummary,
    CardCountsByMaturity,
    RetentionByMaturity,
    MissedSystemBreakdown,
    MissedCardStats,
    MissRateTrendPoint,
    DateRangeDays,
} from '@sekel/db';

const db = () => window.electronAPI.db;

// ── Decks ────────────────────────────────────────────────────────────────────
export const fetchDecks = (userId: string) => db().fetchDecks(userId);
export const fetchDeck = (id: string) => db().fetchDeck(id);
export const createDeck = (deck: DeckInsert) => db().createDeck(deck);
export const updateDeck = (id: string, updates: DeckUpdate) => db().updateDeck(id, updates);
export const deleteDeck = (id: string) => db().deleteDeck(id);
export const deleteDecks = (ids: string[]) => db().deleteDecks(ids);
export const fetchDeckStats = (deckId: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number, planScope?: PlanNewScope) => db().fetchDeckStats(deckId, userId, dailyNewLimit, dailyReviewLimit, planScope);
export const fetchAllDueCardsCount = (userId: string, dailyNewLimit?: number, dailyReviewLimit?: number) => db().fetchAllDueCardsCount(userId, dailyNewLimit, dailyReviewLimit);
export const fetchGlobalRetention = (userId: string, days?: number) => db().fetchGlobalRetention(userId, days);
export const fetchDeckRetentionBatch = (deckIds: string[], userId: string, days?: number) => db().fetchDeckRetentionBatch(deckIds, userId, days);

// ── Cards ────────────────────────────────────────────────────────────────────
export const fetchDueCards = (deckId: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number, examKey?: string, planScope?: PlanNewScope) => db().fetchDueCards(deckId, userId, dailyNewLimit, dailyReviewLimit, examKey, planScope);
export const fetchDueCardsFocused = (deckId: string, systemKeys: string[], examKey: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number) => db().fetchDueCardsFocused(deckId, systemKeys, examKey, userId, dailyNewLimit, dailyReviewLimit);
export const fetchDueCardsCrossDeck = (userId: string, deckIds: string[] | null, dailyNewLimit?: number, dailyReviewLimit?: number, examKey?: string, globalNewLimit?: number) => db().fetchDueCardsCrossDeck(userId, deckIds, dailyNewLimit, dailyReviewLimit, examKey, globalNewLimit);
export const fetchDueCardsFocusedCrossDeck = (userId: string, deckIds: string[] | null, systemKeys: string[], examKey: string, dailyNewLimit?: number, dailyReviewLimit?: number) => db().fetchDueCardsFocusedCrossDeck(userId, deckIds, systemKeys, examKey, dailyNewLimit, dailyReviewLimit);
export const fetchAllCardsForStudy = (deckId: string, limit?: number) => db().fetchAllCardsForStudy(deckId, limit);
export const fetchCardsByIds = (userId: string, cardIds: string[]) => db().fetchCardsByIds(userId, cardIds);
export const countDueInWindow = (userId: string, deckIds: string[] | null, fromISO: string, toISO: string) => db().countDueInWindow(userId, deckIds, fromISO, toISO);
export const updateCardTriage = (userId: string, cardIds: string[], patch: import('./cardTriage').CardTriagePatch) => db().updateCardTriage(userId, cardIds, patch);
export const unsuspendDeck = (userId: string, deckId: string) => db().unsuspendDeck(userId, deckId);
export const fetchAllCardsForDeck = (deckId: string) => db().fetchAllCardsForDeck(deckId);
export const updateCardAfterReview = (cardId: string, updates: Partial<Card>) => db().updateCardAfterReview(cardId, updates);
export const createCard = (card: CardInsert) => db().createCard(card);
export const fetchCardsByNote = (noteId: string) => db().fetchCardsByNote(noteId);

// ── Notes ────────────────────────────────────────────────────────────────────
export const fetchNotesByDeck = (deckId: string) => db().fetchNotesByDeck(deckId);
export const searchNotes = (userId: string, query: string, limit?: number) => db().searchNotes(userId, query, limit);
export const createNote = (note: NoteInsert) => db().createNote(note);
export const updateNote = (id: string, updates: NoteUpdate) => db().updateNote(id, updates);
export const deleteNote = (id: string) => db().deleteNote(id);
export const deleteAllCardsInDeck = (deckId: string) => db().deleteAllCardsInDeck(deckId);
export const createNoteWithCards = (note: NoteInsert, templateCount?: number) => db().createNoteWithCards(note, templateCount);

// ── Note Types ───────────────────────────────────────────────────────────────
export const fetchNoteTypes = (userId: string) => db().fetchNoteTypes(userId);
export const createNoteType = (noteType: NoteTypeInsert) => db().createNoteType(noteType);

// ── Deck Sessions ─────────────────────────────────────────────────────────────
export const createDeckSession = (userId: string, deckId: string) => db().createDeckSession(userId, deckId);
export const createStudySession = (userId: string, kind: 'deck' | 'review_all' | 'focused', representativeDeckId: string, scope: 'all' | 'plan' | null, systemKeys: string[] | null) => db().createStudySession(userId, kind, representativeDeckId, scope, systemKeys);
export const completeDeckSession = (sessionId: string) => db().completeDeckSession(sessionId);
export const fetchSessionAnalytics = (sessionId: string) => db().fetchSessionAnalytics(sessionId);
export const createDeckFromMissedCards = (userId: string, deckName: string, cardIds: string[]) =>
    db().createDeckFromMissedCards(userId, deckName, cardIds);

// ── Reviews ───────────────────────────────────────────────────────────────────
export const insertReview = (params: InsertReviewParams) => db().insertReview(params);
export const deleteReview = (reviewId: string, userId: string) => db().deleteReview(reviewId, userId);
export const recordReview = (cardId: string, updates: Partial<Card>, review: InsertReviewParams) =>
    db().recordReview(cardId, updates, review);
export const undoReview = (cardId: string, revert: Partial<Card>, reviewId: string | null, userId: string) =>
    db().undoReview(cardId, revert, reviewId, userId);
export const fetchUserReviewHistory = (userId: string, days?: number) => db().fetchUserReviewHistory(userId, days);

// ── Statistics ────────────────────────────────────────────────────────────────
export const fetchTodaySummary = (userId: string) => db().fetchTodaySummary(userId);
export const fetchCardCountsByMaturity = (userId: string, deckId?: string) => db().fetchCardCountsByMaturity(userId, deckId);
export const fetchRetentionByMaturity = (userId: string, days?: number) => db().fetchRetentionByMaturity(userId, days);
export const fetchTrueRetention = (userId: string, months?: number) => db().fetchTrueRetention(userId, months);
export const fetchDueForecast = (userId: string, days?: number) => db().fetchDueForecast(userId, days);
export const fetchConfidenceCalibration = (userId: string, days?: number) => db().fetchConfidenceCalibration(userId, days);
export const simulateRetentionWorkload = (userId: string, retentions: number[], opts?: { newPerDay?: number; days?: number; w?: number[] | null }) =>
    db().simulateRetentionWorkload(userId, retentions, opts);
export const fetchSessionClassificationBreakdown = (sessionId: string) => db().fetchSessionClassificationBreakdown(sessionId);
export const fetchMissedCardStats = (userId: string, examKey: string, days: DateRangeDays) => db().fetchMissedCardStats(userId, examKey, days);
export const fetchMissRateTrend = (userId: string, days: DateRangeDays) => db().fetchMissRateTrend(userId, days);
export type { IntelligenceSummary, SystemAccuracyRow } from '../types/electron';
export const getIntelligenceSummary = (userId: string) => db().getIntelligenceSummary(userId);

// ── Export ────────────────────────────────────────────────────────────────────
export const exportDeck = (deckId: string, userId: string) => db().exportDeck(deckId, userId);
export const getExportableCardCount = (deckId: string) => db().getExportableCardCount(deckId);

// ── Yield ─────────────────────────────────────────────────────────────────────
export type { SessionQueueCard, YieldScoreRow, DeckRetentionRow, DeckYieldMix } from '../types/electron';
const yieldApi = () => window.electronAPI.yield;
export const buildSessionQueue = (userId: string, examKey: string, limit?: number) => yieldApi().buildSessionQueue(userId, examKey, limit);
export const getYieldScores = (examKey: string, cardIds?: string[]) => yieldApi().getScores(examKey, cardIds);
export const getYieldExplanation = (cardId: string, examKey: string) => yieldApi().getExplanation(cardId, examKey);

// ── Exam ──────────────────────────────────────────────────────────────────────
export type { BlueprintExam, UserExamProfile } from '../types/electron';
export const EXAM_DATE_SENTINEL = '9999-12-31';
export const isExamDateSet = (date: string | null | undefined): date is string =>
    typeof date === 'string' && date !== EXAM_DATE_SENTINEL;
const examApi = () => window.electronAPI.exam;
export const listExams         = () => examApi().listExams();
export const getExamProfile    = (userId: string) => examApi().getProfile(userId);
export const upsertExamProfile = (userId: string, examId: number, examDate: string | null, sessionMode?: string) =>
    examApi().upsertProfile(userId, examId, examDate, sessionMode);
export const updateExamProfile = (userId: string, updates: { exam_date?: string; session_mode?: string }) =>
    examApi().updateProfile(userId, updates);
export const deleteExamProfile = (userId: string) => examApi().deleteProfile(userId);
export const fetchAllCardIds   = (userId: string) => examApi().fetchAllCardIds(userId);

// ── Plan ──────────────────────────────────────────────────────────────────────
export type { PlanResult, WeeklyProjection, SystemCoverageRow, RebalanceDelta, Plan, ActivePlanResult, DeckUnseenCount, PlanProgress, PlanActivityCounts } from '../types/electron';
const planApi = () => window.electronAPI.plan;
export const computePlan          = (userId: string, examKey: string, deckIds?: string[]) => planApi().compute(userId, examKey, deckIds);
export const getPlanProgress      = (userId: string, activatedAt: string, deckFilter: string[] | null) => planApi().getProgress(userId, activatedAt, deckFilter);
export const getDeckUnseenCounts  = (userId: string) => planApi().getDeckUnseenCounts(userId);
export const createPlan        = (userId: string, examKey: string, cardsPerDay: number, name: string, snapshot: import('../types/electron').PlanResult) =>
    planApi().create(userId, examKey, cardsPerDay, name, snapshot);
export const getActivePlan     = (userId: string, examKey?: string) => planApi().getActive(userId, examKey);
export const listPlans         = (userId: string) => planApi().list(userId);
export const archivePlan       = (userId: string, planId: string) => planApi().archive(userId, planId);
export const deletePlan        = (userId: string, planId: string) => planApi().delete(userId, planId);
export const reactivatePlan    = (userId: string, planId: string) => planApi().reactivate(userId, planId);
export const rebalancePlan     = (userId: string, examKey: string) => planApi().rebalance(userId, examKey);
export const setPlanOverride   = (userId: string, newPerDayOverride: number) => planApi().setOverride(userId, newPerDayOverride);
export const clearPlanOverride = (userId: string) => planApi().clearOverride(userId);
export const updatePlanRate    = (userId: string, examKey: string, newRate: number) => planApi().updateRate(userId, examKey, newRate);
