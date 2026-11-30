import type {
    Deck, DeckInsert, DeckUpdate, DeckStats,
    Note, NoteInsert, NoteUpdate,
    NoteType, NoteTypeInsert,
    Card, CardInsert, CardWithNote,
    Review,
    DeckSession, SessionAnalytics,
    DraftCard, DraftCardInsert, NoteSource,
    Question, QuestionInsert, QuestionAttempt, QuestionAttemptInsert,
    InsertReviewParams, ReviewDayCount,
    TodaySummary, CardCountsByMaturity, RetentionByMaturity,
    MissedSystemBreakdown, MissedCardStats, MissRateTrendPoint, DateRangeDays,
} from '@sekel/db';
import type { TimeTravelPreview, TimeTravelResult } from '../main/db/timeTravel';
import type { PlanNewScope } from '../lib/types';
import type { TrueRetentionSummary } from '../lib/retentionStats';
import type { DueForecast } from '../main/db/retentionService';
import type { WorkloadResult } from '../lib/workloadSim';
import type { CalibrationSummary } from '../lib/confidence';

export type { TrueRetentionSummary, DueForecast, WorkloadResult, CalibrationSummary };

export type AnkiFormat = 'legacy2' | 'legacy1';

// ── Import Options (renderer-visible copies of main/import/types.ts) ──────────

export interface ImportSummaryDeck {
    ankiDeckId: number;
    name: string;
    nameComponents: string[];
    cardCount: number;
    hasConflict: boolean;
    existingDeckId?: string;
}

export interface ImportSummary {
    deckCount: number;
    noteTypeCount: number;
    noteCount: number;
    cardCount: number;
    reviewLogCount: number;
    mediaImageCount: number;
    mediaAudioCount: number;
    decks: ImportSummaryDeck[];
    noteTypeNames: string[];
    warnings: string[];
}

export interface ImportOptionsDeck {
    ankiDeckId: number;
    deckName: string;
    selected: boolean;
    scheduling: 'keep' | 'fresh';
    algorithm: 'fsrs' | 'sm2';
    conflict: 'skip' | 'overwrite' | 'merge' | null;
}

export interface ImportOptionsPayload {
    decks: ImportOptionsDeck[];
    hierarchyMode: 'subdecks' | 'individual';
    mediaMap: Record<string, string>;
    mediaFilePaths: string[];
    tempDir: string;
    userId: string;
}

export interface ImportResult {
    decksCreated: number;
    decksSkipped: number;
    notesInserted: number;
    /** Notes skipped during merge because they already exist in the collection. */
    notesSkipped: number;
    cardsInserted: number;
    reviewsInserted: number;
    mediaExtracted: number;
    mediaSkipped: number;
    mediaWarnings: string[];
}

export interface ApkgImportResult {
    format: AnkiFormat;
    dbFilePath: string;
    mediaMap: Record<string, string>;
    mediaFilePaths: string[];
    warnings: string[];
    tempDir: string;
}

export type ImportStage =
    | 'extracting-media'
    | 'inserting-decks'
    | 'inserting-note-types'
    | 'inserting-notes'
    | 'inserting-cards'
    | 'inserting-reviews'
    | 'cleaning-up'
    | 'complete';

export interface ImportProgress {
    stage: ImportStage;
    /** Optional detail line, e.g. "Extracting 12 media files" */
    detail?: string;
    /** 0–100 estimate */
    percent: number;
}

export interface ElectronImport {
    selectFile: () => Promise<string | null>;
    processApkg: (filePath: string) => Promise<ApkgImportResult>;
    getSummary: (args: {
        dbFilePath: string;
        mediaMap: Record<string, string>;
        mediaFilePaths: string[];
        userId: string;
        tempDir: string;
    }) => Promise<ImportSummary>;
    confirmImport: (payload: ImportOptionsPayload) => Promise<ImportResult>;
    cancel: (tempDir: string) => void;
    cleanup: (tempDir: string) => Promise<void>;
    onImportProgress: (cb: (progress: ImportProgress) => void) => () => void;
}

export interface DocumentChunk {
    id: number;
    text: string;
}

export type DocumentSectionKind =
    | 'chapter'
    | 'frontmatter'
    | 'references'
    | 'appendix'
    | 'content';

export interface DocumentSection {
    id: number;
    title: string;
    kind: DocumentSectionKind;
    /** IDs of the chunks (in DocumentOverview.chunks) belonging to this section. */
    chunkIds: number[];
    wordCount: number;
    /** Auto-derived classifier output. Drives the section picker's default selection. */
    isContent: boolean;
}

export interface DocumentOverview {
    summary: string;
    topics: string[];
    estimatedCardCount: number;
    /** Pre-computed concept chunks. Used by the card generator to skip its own chunking step. */
    chunks: DocumentChunk[];
    /** Chunks grouped into user-facing sections with content-type classification. */
    sections: DocumentSection[];
}

export interface GeneratedCard {
    front: string;
    back: string;
    /** Carries the source format so the persistence layer can store it on the
     *  note, and renderers can apply format-specific styling. */
    format?: CardFormat;
    /** Id of the chunk the card was generated from (SEKEL-165 source links). */
    chunkId?: number;
}

export interface GenerationResult {
    cards: GeneratedCard[];
    stats: {
        generated: number;
        kept: number;
        filtered: number;
    };
}

export type CardFormat = 'basic' | 'cloze' | 'reversed' | 'true-false' | 'compare-contrast' | 'multiple-choice';

export interface AIGenerationOptions {
    /** One or more card formats to generate. Total card count is split evenly across them. */
    cardFormats: CardFormat[];
    difficulty: 'essential' | 'detailed';
    customInstructions?: string;
}

export interface RegenerateCardPayload {
    /** Current front content of the card being edited (may contain HTML / cloze markup). */
    front: string;
    /** Current back content of the card being edited (may contain HTML). */
    back: string;
    /** The card's format, so the regenerated card keeps the same shape. Defaults to 'basic'. */
    format?: CardFormat;
    difficulty?: 'essential' | 'detailed';
    language?: string;
    customInstructions?: string;
}

/** "Why?" after a miss (SEKEL-171). Main adds the note's stored source excerpt itself. */
export interface ExplainCardPayload {
    noteId: string;
    /** The card's question as the learner saw it (plain text). */
    question: string;
    /** The correct answer (plain text). */
    answer: string;
    /** UI language; the explanation is written in it. */
    locale: string;
    /** Skip the local cache and ask again. */
    regenerate?: boolean;
}

export interface CardExplanation {
    hint: string;
    explanation: string;
    /** The source excerpt supports the answer (only ever true when the card has one). */
    grounded: boolean;
    unsupported_reason: string | null;
    /** The card had a source excerpt, and the AI was told to stick to it. */
    has_source: boolean;
}

export type ExplainErrorCode = 'offline' | 'sign_in' | 'daily_limit' | 'needs_update' | 'unavailable' | 'no_text' | 'error';

export type ExplainCardOutcome =
    | { ok: true; result: CardExplanation; cached: boolean }
    | { ok: false; code: ExplainErrorCode };

/** Question bank (SEKEL-172). */
export interface GeneratedQuestion {
    stem: string;
    choices: string[];
    correct_index: number;
    explanation: string;
    rationales: string[];
    difficulty: 'easy' | 'medium' | 'hard';
    chunk_id: number | null;
    system: string | null;
    concept: string | null;
}

export interface GenerateQuestionsPayload {
    chunks: Array<{ id: number; text: string }>;
    count: number;
    locale: string;
    depth?: 'essential' | 'detailed';
    /** The primary exam: generated questions may be tagged with one of its systems. */
    examKey?: string | null;
    /** Stems already generated for this material ("Generate more"). */
    avoid?: string[];
}

export type GenerateQuestionsOutcome =
    | { ok: true; questions: GeneratedQuestion[]; dropped: number }
    | { ok: false; code: ExplainErrorCode };

export type QuestionPool = 'all' | 'unseen' | 'incorrect' | 'flagged';

export interface BuildBlockOptions {
    deckIds?: string[] | null;
    systemKeys?: string[] | null;
    pool?: QuestionPool;
    limit: number;
}

export interface QuestionBankSummary {
    active: number;
    drafts: number;
    seen: number;
    flagged: number;
    byDeck: Array<{ deckId: string; deckName: string; total: number; unseen: number; incorrect: number }>;
    bySystem: Array<{ systemKey: string; label: string; total: number; unseen: number }>;
}

export interface QuestionAttemptHistoryRow {
    questionId: string;
    correct: boolean;
    mode: 'tutor' | 'exam' | 'pretest';
    timeMs: number | null;
    createdAt: string;
    deckId: string | null;
    deckName: string | null;
    systemKey: string | null;
    systemLabel: string | null;
}

export interface RelatedCardHit {
    noteId: string;
    deckId: string;
    deckName: string;
    snippet: string;
    cardIds: string[];
    suspendedCardIds: string[];
    score: number;
}

interface ElectronQuestions {
    generate: (payload: GenerateQuestionsPayload) => Promise<GenerateQuestionsOutcome>;
    save: (userId: string, questions: QuestionInsert[]) => Promise<Question[]>;
    list: (userId: string, status: 'draft' | 'active') => Promise<Question[]>;
    acceptDrafts: (userId: string, ids: string[], deckId: string) => Promise<number>;
    delete: (userId: string, ids: string[]) => Promise<number>;
    setFlag: (userId: string, id: string, flagged: boolean) => Promise<boolean>;
    buildBlock: (userId: string, opts: BuildBlockOptions) => Promise<Question[]>;
    recordAttempts: (userId: string, attempts: QuestionAttemptInsert[]) => Promise<QuestionAttempt[]>;
    summary: (userId: string) => Promise<QuestionBankSummary>;
    history: (userId: string, days: number | null) => Promise<QuestionAttemptHistoryRow[]>;
    findRelatedCards: (userId: string, questionId: string) => Promise<RelatedCardHit[]>;
}

export interface AIProgress {
    phase: 'chunking' | 'generating' | 'refining' | 'done';
    current: number;
    total: number;
}

export interface SystemAccuracyRow {
    systemKey: string;
    label: string;
    /**
     * Null when the system doesn't yet have enough reviews to assess accuracy.
     * Treat as "awaiting data", not as 100%.
     */
    accuracy: number | null;
    blueprintWeightMin: number;
    blueprintWeightMax: number;
    dueCardsCount: number;
    totalReviewsInWindow: number;
    /** Minimum reviews needed before accuracy is reported. UI shows progress toward this. */
    minReviewsForSignal: number;
}

export interface IntelligenceSummary {
    daysUntilExam: number | null;
    examLabel: string | null;
    examKey: string | null;
    weakestSystem: {
        label: string;
        systemKey: string;
        accuracy: number;
        blueprintWeightMin: number;
        blueprintWeightMax: number;
        dueCardsCount: number;
        highLeverageCards: number;
    } | null;
    systemBreakdown: SystemAccuracyRow[];
    prioritizedCardCount: number;
    deprioritizedCardCount: number;
    totalDueCount: number;
    suggestedDeckId: string | null;
    hasClassifications: boolean;
}

interface ElectronDB {
    // Decks
    fetchDecks:            (userId: string) => Promise<Deck[]>;
    fetchDeck:             (id: string) => Promise<Deck | null>;
    createDeck:            (deck: DeckInsert) => Promise<Deck>;
    updateDeck:            (id: string, updates: DeckUpdate) => Promise<Deck>;
    deleteDeck:            (id: string) => Promise<void>;
    deleteDecks:           (ids: string[]) => Promise<void>;
    /** True when a deck of this user was converted from the retired SM-2 mode and the notice wasn't dismissed. */
    fetchFsrsGradingNotice: (userId: string) => Promise<boolean>;
    clearFsrsGradingNotice: (userId: string) => Promise<void>;
    fetchDeckStats:        (deckId: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number, planScope?: PlanNewScope) => Promise<DeckStats>;
    fetchAllDueCardsCount: (userId: string, dailyNewLimit?: number, dailyReviewLimit?: number) => Promise<number>;
    fetchGlobalRetention:  (userId: string, days?: number) => Promise<number | null>;
    fetchDeckRetentionBatch: (deckIds: string[], userId: string, days?: number) => Promise<DeckRetentionRow[]>;
    // Statistics
    fetchTodaySummary:                    (userId: string) => Promise<TodaySummary>;
    fetchCardCountsByMaturity:            (userId: string, deckId?: string) => Promise<CardCountsByMaturity>;
    fetchRetentionByMaturity:             (userId: string, days?: number) => Promise<RetentionByMaturity>;
    fetchTrueRetention:                  (userId: string, months?: number) => Promise<TrueRetentionSummary>;
    fetchDueForecast:                    (userId: string, days?: number) => Promise<DueForecast>;
    fetchConfidenceCalibration:          (userId: string, days?: number) => Promise<CalibrationSummary>;
    simulateRetentionWorkload:           (userId: string, retentions: number[], opts?: { newPerDay?: number; days?: number; w?: number[] | null }) => Promise<WorkloadResult[]>;
    fetchSessionClassificationBreakdown: (sessionId: string) => Promise<MissedSystemBreakdown[]>;
    fetchMissedCardStats:                (userId: string, examKey: string, days: DateRangeDays) => Promise<MissedCardStats>;
    fetchMissRateTrend:                  (userId: string, days: DateRangeDays) => Promise<MissRateTrendPoint[]>;
    getIntelligenceSummary:              (userId: string) => Promise<IntelligenceSummary>;
    // Cards
    fetchDueCards:         (deckId: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number, examKey?: string, planScope?: PlanNewScope) => Promise<CardWithNote[]>;
    fetchDueCardsFocused:  (deckId: string, systemKeys: string[], examKey: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number) => Promise<CardWithNote[]>;
    fetchDueCardsCrossDeck: (userId: string, deckIds: string[] | null, dailyNewLimit?: number, dailyReviewLimit?: number, examKey?: string, globalNewLimit?: number) => Promise<CardWithNote[]>;
    fetchDueCardsFocusedCrossDeck: (userId: string, deckIds: string[] | null, systemKeys: string[], examKey: string, dailyNewLimit?: number, dailyReviewLimit?: number) => Promise<CardWithNote[]>;
    fetchAllCardsForStudy: (deckId: string, limit?: number) => Promise<CardWithNote[]>;
    fetchCardsByIds:       (userId: string, cardIds: string[]) => Promise<CardWithNote[]>;
    countDueInWindow:      (userId: string, deckIds: string[] | null, fromISO: string, toISO: string) => Promise<number>;
    /** Suspend / bury / flag / leech the user's cards (SEKEL-162). Writes no review rows. Resolves to the number changed. */
    updateCardTriage:      (userId: string, cardIds: string[], patch: import('../lib/cardTriage').CardTriagePatch) => Promise<number>;
    /** Unsuspends every suspended card in a deck. Resolves to the number changed. */
    unsuspendDeck:         (userId: string, deckId: string) => Promise<number>;
    fetchAllCardsForDeck:  (deckId: string) => Promise<CardWithNote[]>;
    updateCardAfterReview: (cardId: string, updates: Partial<Card>) => Promise<Card>;
    createCard:            (card: CardInsert) => Promise<Card>;
    fetchCardsByNote:      (noteId: string) => Promise<Card[]>;
    // Notes
    fetchNotesByDeck:      (deckId: string) => Promise<Note[]>;
    /** Card-text search for the command palette (≤ 20 hits, newest edits first). */
    searchNotes:           (userId: string, query: string, limit?: number) => Promise<import('../main/db/noteSearch').NoteSearchHit[]>;
    createNote:            (note: NoteInsert) => Promise<Note>;
    updateNote:            (id: string, updates: NoteUpdate) => Promise<Note>;
    deleteNote:            (id: string) => Promise<void>;
    deleteAllCardsInDeck:  (deckId: string) => Promise<void>;
    createNoteWithCards:   (note: NoteInsert, templateCount?: number) => Promise<{ note: Note; cards: Card[] }>;
    // Note Types
    fetchNoteTypes:        (userId: string) => Promise<NoteType[]>;
    createNoteType:        (noteType: NoteTypeInsert) => Promise<NoteType>;
    // Reviews
    insertReview:          (params: InsertReviewParams) => Promise<Review>;
    deleteReview:          (reviewId: string, userId: string) => Promise<boolean>;
    /** One rating, atomically: the card's new schedule and its review row. */
    recordReview:          (cardId: string, updates: Partial<Card>, review: InsertReviewParams) => Promise<{ card: Card; review: Review }>;
    /** Undo of one rating, atomically: restores the card and deletes the review. */
    undoReview:            (cardId: string, revert: Partial<Card>, reviewId: string | null, userId: string) => Promise<Card>;
    fetchUserReviewHistory: (userId: string, days?: number) => Promise<ReviewDayCount[]>;
    // Sessions
    createDeckSession:     (userId: string, deckId: string) => Promise<DeckSession>;
    createStudySession:    (userId: string, kind: 'deck' | 'review_all' | 'focused', representativeDeckId: string, scope: 'all' | 'plan' | null, systemKeys: string[] | null) => Promise<DeckSession>;
    completeDeckSession:   (sessionId: string) => Promise<DeckSession>;
    abandonOpenSessions:          (userId: string) => Promise<void>;
    fetchBulkClassifiedCardCount: (deckIds: string[]) => Promise<number>;
    fetchSessionAnalytics: (sessionId: string) => Promise<SessionAnalytics | null>;
    createDeckFromMissedCards: (userId: string, deckName: string, cardIds: string[]) => Promise<Deck>;
    // Drafts
    fetchDrafts:           (userId: string) => Promise<DraftCard[]>;
    saveDraft:             (userId: string, draft: DraftCardInsert) => Promise<DraftCard>;
    updateDraft:           (id: string, updates: Partial<Pick<DraftCard, 'front' | 'back'>>) => Promise<DraftCard>;
    deleteDraft:           (id: string) => Promise<void>;
    clearDrafts:           (userId: string) => Promise<void>;
    /** Saves a whole generation run (or restores rejected drafts) in one transaction. */
    saveDrafts:            (userId: string, drafts: DraftCardInsert[]) => Promise<DraftCard[]>;
    deleteDrafts:          (userId: string, ids: string[]) => Promise<number>;
    /** Accepts drafts into a deck as notes (format + source carried over) and deletes them. */
    acceptDrafts:          (userId: string, ids: string[], deckId: string) => Promise<{ cardIds: string[]; accepted: number }>;
    /** Insert a bundled sample deck (SEKEL-166) in the given UI language. */
    createSampleDeck:      (userId: string, sampleId: string, language: string) => Promise<{ deckId: string; deckName: string; cardCount: number }>;
    /** A note's source link (SEKEL-165), or null when it has none. */
    fetchNoteSource:       (noteId: string) => Promise<NoteSource | null>;
    // Export
    exportDeck:            (deckId: string, userId: string) => Promise<string | null>;
    getExportableCardCount: (deckId: string) => Promise<{ ankiCards: number; sekelCards: number }>;
    exportSekel:           (userId: string, deckId: string | null, includeMedia: boolean) => Promise<string | null>;
    getSekelImportSummary: (filePath: string) => Promise<SekelImportSummary>;
    importSekel:           (filePath: string, userId: string) => Promise<SekelImportResult>;
    // Media
    saveMediaFile:         (params: { buffer: ArrayBuffer; filename: string; userId: string; mimeType: string }) => Promise<string>;
    // Time Travel
    timeTravelPreview:     (userId: string, daysBack: number) => Promise<TimeTravelPreview>;
    timeTravelExecute:     (userId: string, daysBack: number) => Promise<TimeTravelResult>;
    // Deletion Log
    getDeletedItems:       () => Promise<DeletedItem[]>;
    // Integrity
    checkIntegrity:        () => Promise<string>;
}

export interface ThresholdShiftResult {
    shifted: boolean;
    multiplier: number;
    daysUntilExam: number | null;
}

interface ElectronNotify {
    /** `planCue` (SEKEL-166): the study plan's cue for the reminder copy; omit to keep the last one, null to clear. */
    configure: (config: { userId: string; enabled: boolean; reminderTimes: string[]; planCue?: { cue: string | null; cueText: string | null } | null }) => Promise<void>;
    streak: (userId: string) => Promise<number>;
    thresholdShift: (userId: string) => Promise<ThresholdShiftResult>;
    show: (title: string, body: string) => Promise<void>;
    /** Tell main which UI language to render notification copy in. */
    setLanguage: (language: string) => Promise<string>;
    /** A study session opened (true) / closed (false) — reminders pause meanwhile. */
    sessionActive: (active: boolean) => Promise<void>;
}

export interface DeletedItem {
    type: 'deck' | 'note';
    id: string;
    timestamp: string;
    data: Record<string, unknown>;
    meta?: Record<string, unknown>;
}

export interface SekelImportSummary {
    formatVersion: number;
    exportDate: string;
    deckCount: number;
    noteTypeCount: number;
    noteCount: number;
    cardCount: number;
    reviewCount: number;
    sessionCount: number;
    hasMedia: boolean;
    deckNames: string[];
}

export interface SekelImportResult {
    decksCreated: number;
    notesInserted: number;
    cardsInserted: number;
    reviewsInserted: number;
    sessionsInserted: number;
    mediaExtracted: number;
    /** Non-fatal problems (e.g. media files that were skipped). */
    warnings: string[];
}

export interface BackupInfo {
    filename: string;
    filePath: string;
    timestamp: string;
    sizeBytes: number;
    /** 'manual' = user-created (never pruned); 'auto' = app restore point (newest 10 kept). */
    kind: 'manual' | 'auto';
}

export interface RestoreResult {
    success: boolean;
    safetyBackup?: BackupInfo;
    error?: string;
    /** True when the restore failed after the swap and the previous data was put back. */
    rolledBack?: boolean;
}

interface ElectronBackup {
    list:           () => Promise<BackupInfo[]>;
    create:         () => Promise<BackupInfo | null>;
    /** Restores the backup with this filename (from list()); paths are rejected. */
    restore:        (filename: string) => Promise<RestoreResult>;
    delete:         (filename: string) => Promise<boolean>;
    getTotalSize:   () => Promise<number>;
    /** Relaunch the app (used right after a successful restore). */
    restart:        () => Promise<void>;
    onCreated:      (cb: (info: BackupInfo) => void) => () => void;
    onOpenRestore:  (cb: () => void) => () => void;
}

/** Supabase session the renderer pushes to main for RLS-scoped cloud writes. */
export interface CloudBackupSessionInput {
    userId: string;
    accessToken: string;
    refreshToken: string;
    expiresAt?: number;
}

export interface CloudSnapshotInfo {
    id: string;
    createdAt: string;
    generation: 'daily' | 'weekly' | 'monthly';
    sizeBytes: number;
    reviewCount: number | null;
    appVersion: string | null;
}

export interface CloudRestoreResult {
    success: boolean;
    error?: string;
    /** Local safety backup filename created before overwriting, if any. */
    safetyBackup?: string;
}

interface ElectronCloudBackup {
    setSession:   (session: CloudBackupSessionInput | null) => Promise<void>;
    clearSession: () => Promise<void>;
    /** Cheap per-review ping; snapshots automatically at the 25-review threshold. */
    requestCheck: (reviewDelta?: number) => Promise<void>;
    /** Manual "back up now" — bypasses the hourly cap. Resolves true on success. */
    snapshotNow:  () => Promise<boolean>;
    list:         () => Promise<CloudSnapshotInfo[]>;
    restore:      (snapshotId: string) => Promise<CloudRestoreResult>;
    /** Relaunch the app (used right after a cloud restore). */
    restart:      () => Promise<void>;
}

/** Row-level cloud sync (main/sync). */
export type { SyncStatus } from '../main/sync/types';

interface ElectronSync {
    getStatus: () => Promise<import('../main/sync/types').SyncStatus>;
    /** Full cycle now (upload, then download); also retries parked rows. */
    syncNow:   () => Promise<import('../main/sync/types').SyncStatus>;
    /** Puts rows the server rejected back in the queue and syncs now. */
    retryFailed: () => Promise<import('../main/sync/types').SyncStatus>;
    /** The network came back: pull / push soon, skipping any backoff. */
    nudge:     () => Promise<void>;
    onStatus:  (cb: (status: import('../main/sync/types').SyncStatus) => void) => () => void;
    /** Changes pulled from another device were written locally (tables touched). */
    onApplied: (cb: (tables: string[]) => void) => () => void;
}

/** Personalized FSRS parameters (SEKEL-170). */
interface ElectronFsrs {
    /** How much usable review history there is and what's still missing. */
    status: (userId: string) => Promise<import('../lib/fsrsPersonalization').Eligibility>;
    /** Fits parameters in a utility process; the renderer saves an adopted result. */
    optimize: (userId: string) => Promise<import('../main/fsrs/optimizerCore').OptimizeOutcome>;
    onProgress: (cb: (progress: import('../main/fsrs/optimizerCore').OptimizeProgress) => void) => () => void;
    /** The weights main-process retrievability math uses (null = defaults). */
    setActiveWeights: (w: number[] | null) => Promise<boolean>;
}

export interface YieldScoreRow {
    cardId: string;
    yieldScore: number | null;
    yieldLevel: 'high' | 'medium' | 'low' | 'unclassified';
    systemKey: string | null;
    topicKey: string | null;
}

/** Per-deck retention numerator/denominator over a window (SEKEL-138). */
export interface DeckRetentionRow {
    deckId: string;
    nonAgain: number;
    total: number;
}

/** Per-deck yield-level distribution (SEKEL-138); unclassified is derived from deck totals. */
export interface DeckYieldMix {
    deckId: string;
    high: number;
    medium: number;
    low: number;
}

export interface SessionQueueCard extends CardWithNote {
    yield_score: number | null;
    yield_level: 'high' | 'medium' | 'low' | 'unclassified';
    prioritization_score: number;
    system_key: string | null;
    topic_key: string | null;
    time_multiplier: number;
    days_until_exam: number | null;
}

interface ElectronYield {
    classifyCard:      (cardId: string, examKey: string) => Promise<BatchClassifyResult>;
    classifyBatch:     (cardIds: string[], examKey: string, force?: boolean, options?: { skipRelevanceCheck?: boolean }) => Promise<BatchClassifyResult>;
    clearDeckClassifications: (deckId: string, examKey: string) => Promise<{ clearedCards: number }>;
    getScores:         (examKey: string, cardIds?: string[]) => Promise<YieldScoreRow[]>;
    getExplanation:    (cardId: string, examKey: string) => Promise<string>;
    buildSessionQueue: (userId: string, examKey: string, limit?: number) => Promise<SessionQueueCard[]>;
    getDeckClassificationCount: (deckId: string, examKey: string) => Promise<DeckClassificationCount>;
    getDeckYieldMix: (deckIds: string[], examKey: string) => Promise<DeckYieldMix[]>;
}

export interface DeckClassificationCount {
    /** Cards mapped to the exam blueprint with enough confidence to get a yield level. */
    classified: number;
    /** Cards that were checked but aren't exam material. */
    notRelated: number;
    total: number;
}

/** A deck whose sampled cards mostly weren't exam material, so it wasn't classified. */
export interface SkippedDeck {
    deckId: string;
    deckName: string;
    /** Cards from this deck in the request that were left unclassified. */
    cardCount: number;
    /** Sampled cards the AI judged. */
    sampled: number;
    /** Of those, how many were exam material. */
    relevant: number;
    /** What the AI thinks the deck is about, e.g. "C# programming". */
    subject: string | null;
}

export interface BatchClassifyResult {
    /** Cards mapped to the blueprint. */
    classified: number;
    /** Cards checked and found not to be exam material. */
    notRelated: number;
    /** Cards already classified (not re-run unless forced). */
    skipped: number;
    errors: number;
    skippedDecks: SkippedDeck[];
    /** Stopped because the user is signed out or out of today's AI allowance. */
    stoppedEarly: boolean;
}

export interface BlueprintExam {
    id: number;
    exam_key: string;
    label: string;
}

export interface UserExamProfile {
    id: number;
    user_id: string;
    exam_id: number;
    exam_date: string;
    is_primary: number;
    session_mode: 'auto' | 'mixed' | 'triage';
    created_at: string;
    updated_at: string;
    exam_key: string;
    exam_label: string;
}

interface ElectronExam {
    listExams:       () => Promise<BlueprintExam[]>;
    getProfile:      (userId: string) => Promise<UserExamProfile | null>;
    upsertProfile:   (userId: string, examId: number, examDate: string | null, sessionMode?: string) => Promise<UserExamProfile>;
    updateProfile:   (userId: string, updates: { exam_date?: string; session_mode?: string }) => Promise<UserExamProfile | null>;
    deleteProfile:   (userId: string) => Promise<void>;
    fetchAllCardIds: (userId: string) => Promise<string[]>;
}

interface ElectronObs {
    getMetrics: () => Promise<import('@sekel/observability').MetricSnapshot>;
}

// ── Plan Mode ─────────────────────────────────────────────────────────────────

export interface WeeklyProjection {
    week: number;
    newCardsPerDay: number;
    estimatedReviewsPerDay: number;
    estimatedTotalMinutes: number;
}

export interface SystemCoverageRow {
    systemKey: string;
    label: string;
    blueprintWeightMidpoint: number;
    /** Unseen (state='new') classified cards in this system, within plan scope. */
    totalCards: number;
    /** Studied (non-new) classified cards in this system, within plan scope. */
    seenCards: number;
    cardsInPlan: number;
    cardsSkipped: number;
    coveragePct: number;
    performanceNeed: number;
}

export interface DeckUnseenCount {
    deckId: string;
    name: string;
    unseenCount: number;
}

export interface PlanResult {
    examKey: string;
    examDate: string;
    availableDays: number;
    unseenTotal: number;
    unseenHighYield: number;
    unseenMediumYield: number;
    unseenLowYield: number;
    unseenUnclassified: number;
    recommendedNewPerDay: number;
    projectedCoverage: number;
    projectedCoverageCount: number;
    weeklyProjection: WeeklyProjection[];
    systemCoverage: SystemCoverageRow[];
    dailyTimeBudgetMinutes: number;
    projectedPeakDailyMinutes: number;
    /** Per-card minutes used for this projection — calibrated from the user's real
     *  review durations (falls back to model defaults). */
    minutesPerNewCard: number;
    minutesPerReview: number;
    /** Deck IDs this plan was scoped to; null = all decks, [] = no decks (every
     *  scoped deck deleted — never treated as "all"). */
    deckFilter: string[] | null;
    generatedAt: string;
}

export interface RebalanceDelta {
    previousNewPerDay: number;
    newNewPerDay: number;
    daysMissed: number;
    availableDaysRemaining: number;
    canExtendTimeline: boolean;
    /** Start of the evaluation window (ISO): when the current rate took effect.
     *  daysMissed only counts days after this, so it resets when a rate is accepted. */
    evaluatedSince: string;
}

export interface Plan {
    id: string;
    userId: string;
    examKey: string;
    name: string;
    /** The number the user chose to commit to. */
    cardsPerDay: number;
    /** What computePlan recommended at creation time. */
    suggestedPerDay: number;
    /** Full PlanResult snapshot at commit time. */
    snapshot: PlanResult;
    /** Deck IDs this plan was scoped to; null = all decks, [] = no decks. */
    deckFilter: string[] | null;
    status: 'active' | 'archived';
    activatedAt: string;
    createdAt: string;
    updatedAt: string;
}

export interface ActivePlanResult {
    plan: Plan;
    /** Live-recomputed display view (coverage / weekly projection / system coverage /
     *  current unseen pool / days-to-exam) from the plan's committed inputs; null when
     *  a recompute isn't possible (fall back to plan.snapshot). plan.snapshot stays the
     *  immutable commit-time record used by the plan history. */
    liveView: PlanResult | null;
    /** plan_override_expires_at from user_profiles; null when no override is active. */
    overrideExpiresAt: string | null;
    /** user_profiles.daily_new_limit — equals cardsPerDay normally, override value when active. */
    currentDailyNewLimit: number;
}

export interface PlanActivityCounts {
    again: number;
    hard:  number;
    good:  number;
    easy:  number;
    total: number;
}

export interface PlanProgress {
    /** New cards introduced since plan was activated. */
    studiedSincePlanStart: number;
    /** Cards still in state = 'new' right now (within plan scope). */
    currentUnseen: number;
    /** New cards introduced today. */
    studiedToday: number;
    /** Rating breakdown of all reviews for cards in scope. */
    activityToday:           PlanActivityCounts;
    activityLast7Days:       PlanActivityCounts;
    activitySincePlanStart:  PlanActivityCounts;
}

interface ElectronPlan {
    compute:              (userId: string, examKey: string, deckIds?: string[]) => Promise<PlanResult | null>;
    getDeckUnseenCounts:  (userId: string) => Promise<DeckUnseenCount[]>;
    create:        (userId: string, examKey: string, cardsPerDay: number, name: string, snapshot: PlanResult) => Promise<Plan | null>;
    getActive:     (userId: string, examKey?: string) => Promise<ActivePlanResult | null>;
    list:          (userId: string) => Promise<Plan[]>;
    archive:       (userId: string, planId: string) => Promise<string>;
    delete:        (userId: string, planId: string) => Promise<void>;
    reactivate:    (userId: string, planId: string) => Promise<Plan | null>;
    rebalance:     (userId: string, examKey: string) => Promise<RebalanceDelta | null>;
    getProgress:   (userId: string, activatedAt: string, deckFilter: string[] | null) => Promise<PlanProgress | null>;
    setOverride:   (userId: string, newPerDayOverride: number) => Promise<void>;
    clearOverride: (userId: string) => Promise<void>;
    /** Commit a new committed daily-new rate to the active plan (rebalance "accept"). */
    updateRate:    (userId: string, examKey: string, newRate: number) => Promise<void>;
    fetchPlansReferencingDecks: (userId: string, deckIds: string[]) => Promise<{ id: string; name: string }[]>;
}

interface DeepLinkAPI {
    /** Returns the URL the app was launched with (cold-start), or null. Cleared on read. */
    getInitial: () => Promise<string | null>;
    /** Subscribe to deep links delivered while the app is already running. Returns an unsubscribe fn. */
    on: (cb: (url: string) => void) => () => void;
}

export interface UpdateDownloadedPayload {
    version: string;
    notes: string | null;
}

interface ElectronUpdate {
    onDownloaded: (cb: (data: UpdateDownloadedPayload) => void) => () => void;
    install: () => Promise<void>;
}

interface ElectronTour {
    /** Fired when the user picks Help → Replay Tour from the application menu. */
    onReplay: (cb: () => void) => () => void;
}

/** Focus mode (SEKEL-167): the study window goes full screen; SEKEL notifications are held back. */
interface ElectronWindow {
    /** Resolves to the window state after the change (null if no window). */
    setFocusMode: (active: boolean) => Promise<{
        active: boolean;
        fullScreen: boolean;
        bounds: { x: number; y: number; width: number; height: number };
    } | null>;
    /** The window left full screen by other means (OS shortcut): focus mode ended. */
    onFocusModeEnded: (cb: () => void) => () => void;
}

interface ElectronAPI {
    /** Static. NodeJS.Platform value resolved at preload load. */
    platform: NodeJS.Platform;
    deepLink: DeepLinkAPI;
    generateCards: (text: string, count?: number, language?: string, options?: AIGenerationOptions) => Promise<GeneratedCard[]>;
    generateCardsFromContext: (summary: string, content: string, count: number, language?: string, options?: AIGenerationOptions, chunks?: DocumentChunk[]) => Promise<GenerationResult>;
    /** Regenerate a single existing card from its own front/back + format. Returns one fresh card. */
    regenerateCard: (payload: RegenerateCardPayload) => Promise<GeneratedCard>;
    /** "Why?" after a miss (SEKEL-171): from the local cache or the ai-proxy. Resolves with an error code instead of rejecting. */
    explainCard: (payload: ExplainCardPayload) => Promise<ExplainCardOutcome>;
    onAIProgress: (cb: (progress: AIProgress) => void) => () => void;
    parseDocument: (file: { name: string, buffer?: ArrayBuffer, url?: string, type: string, language?: string }) => Promise<{ filename: string; content: string }>;
    generateSummary: (documents: Record<string, string>, language?: string) => Promise<DocumentOverview>;
    getSupabaseConfig: () => Promise<{ url: string; anonKey: string }>;
    notify: ElectronNotify;
    import: ElectronImport;
    db: ElectronDB;
    obs: ElectronObs;
    yield: ElectronYield;
    questions: ElectronQuestions;
    backup: ElectronBackup;
    cloudBackup: ElectronCloudBackup;
    sync: ElectronSync;
    fsrs: ElectronFsrs;
    exam: ElectronExam;
    plan: ElectronPlan;
    update: ElectronUpdate;
    tour: ElectronTour;
    window: ElectronWindow;
}

declare global {
    interface Window {
        electronAPI: ElectronAPI;
    }
    // Inlined at build time by electron.vite.config.ts from package.json's
    // version field. Available in renderer and preload bundles.
    const __APP_VERSION__: string;
}

export { };
