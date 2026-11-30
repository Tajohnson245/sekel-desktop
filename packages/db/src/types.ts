/**
 * TypeScript type definitions matching Supabase schema
 * for Sekel flashcard system
 */

// ─────────────────────────────────────────────────────────────────
// Card State (matches Postgres enum)
// ─────────────────────────────────────────────────────────────────
export type CardState = 'new' | 'learning' | 'review' | 'relearning';

// ─────────────────────────────────────────────────────────────────
// Rating (matches Postgres enum)
// ─────────────────────────────────────────────────────────────────
export type Rating = 'again' | 'hard' | 'good' | 'easy';

// ─────────────────────────────────────────────────────────────────
// Deck
// ─────────────────────────────────────────────────────────────────
export interface Deck {
    id: string;
    user_id: string;
    name: string;
    description: string | null;
    algorithm: 'fsrs' | 'sm2';
    parent_id: string | null;
    anki_id: number | null;
    anki_meta: string | null;
    created_at: string;
    updated_at: string;
}

export type DeckInsert = Omit<Deck, 'id' | 'created_at' | 'updated_at' | 'anki_meta'> & { anki_meta?: string | null };
export type DeckUpdate = Partial<Omit<Deck, 'id' | 'user_id' | 'created_at' | 'updated_at'>>;

// ─────────────────────────────────────────────────────────────────
// Note Type (defines card templates)
// ─────────────────────────────────────────────────────────────────
export interface FieldDefinition {
    name: string;
}

export interface CardTemplate {
    name: string;
    front_template: string;
    back_template: string;
}

export interface NoteType {
    id: string;
    user_id: string;
    anki_id: number | null;
    anki_meta: string | null;
    name: string;
    fields: FieldDefinition[];
    card_templates: CardTemplate[];
    created_at: string;
    updated_at: string;
}

export type NoteTypeInsert = Omit<NoteType, 'id' | 'created_at' | 'updated_at' | 'anki_id' | 'anki_meta'> & { anki_id?: number | null; anki_meta?: string | null };
export type NoteTypeUpdate = Partial<Omit<NoteType, 'id' | 'user_id' | 'created_at' | 'updated_at'>>;

// ─────────────────────────────────────────────────────────────────
// Card format — drives format-specific renderer styling. Persisted on
// the note (the generation source) rather than the card (a note+template
// pair) because format is a property of the content, not the template.
// Null for pre-AI rows and imported Anki notes.
// ─────────────────────────────────────────────────────────────────
export type CardFormat =
    | 'basic'
    | 'cloze'
    | 'reversed'
    | 'true-false'
    | 'compare-contrast'
    | 'multiple-choice';

// ─────────────────────────────────────────────────────────────────
// Note (source content)
// ─────────────────────────────────────────────────────────────────
export interface Note {
    id: string;
    user_id: string;
    deck_id: string;
    note_type_id: string;
    fields: Record<string, string>;
    tags: string[];
    format: CardFormat | null;
    anki_id: number | null;
    anki_guid: string | null;
    anki_meta: string | null;
    // Source link (SEKEL-165). Optional on the type: older rows/payloads lack them.
    /** Name of the document / video an AI card was generated from. */
    source_doc_name?: string | null;
    /** JSON locator: { page?, slide?, chunk?, start?, end? } (offsets into the chunk). */
    source_ref?: string | null;
    /** ≤600-char excerpt of the source the card was generated from. */
    source_excerpt?: string | null;
    created_at: string;
    updated_at: string;
}

export type NoteInsert = Omit<Note, 'id' | 'created_at' | 'updated_at' | 'anki_id' | 'anki_guid' | 'anki_meta' | 'format'> & { anki_id?: number | null; anki_guid?: string | null; anki_meta?: string | null; format?: CardFormat | null };

/** The source columns of a note or draft (SEKEL-165). */
export interface NoteSource {
    source_doc_name: string | null;
    source_ref: string | null;
    source_excerpt: string | null;
}
export type NoteUpdate = Partial<Omit<Note, 'id' | 'user_id' | 'created_at' | 'updated_at'>>;

// ─────────────────────────────────────────────────────────────────
// Card (FSRS scheduling state)
// ─────────────────────────────────────────────────────────────────
export interface Card {
    id: string;
    user_id: string;
    anki_id: number | null;
    anki_meta: string | null;
    ease_factor: number | null;
    note_id: string;
    template_index: number;

    // FSRS state
    state: CardState;
    due: string;
    stability: number;
    difficulty: number;
    elapsed_days: number;
    scheduled_days: number;
    reps: number;
    lapses: number;
    last_review: string | null;
    /** ts-fsrs (re)learning step index. Local SQLite only; absent on older rows/types. */
    learning_steps?: number;

    // Triage (SEKEL-162). Optional on the type: older rows/payloads lack them.
    /** 1 = suspended: out of every study queue and due count until unsuspended. */
    suspended?: number;
    /** UTC ISO instant the card is buried until (next local day start); null = not buried. */
    buried_until?: string | null;
    /** 0 = no flag, 1–7 = Anki flag colour (red, orange, green, blue, pink, turquoise, purple). */
    flag?: number;
    /** 1 = leech: lapsed LEECH_LAPSE_THRESHOLD+ times. */
    is_leech?: number;

    created_at: string;
    updated_at: string;
}

export type CardInsert = Omit<Card, 'id' | 'created_at' | 'updated_at' | 'anki_id' | 'anki_meta' | 'ease_factor'> & { anki_id?: number | null; anki_meta?: string | null; ease_factor?: number | null };
export type CardUpdate = Partial<Omit<Card, 'id' | 'user_id' | 'note_id' | 'template_index' | 'created_at' | 'updated_at'>>;

// ─────────────────────────────────────────────────────────────────
// Session Status (matches Postgres enum)
// ─────────────────────────────────────────────────────────────────
export type SessionStatus = 'in_progress' | 'completed';

// How a session was launched. 'deck' = single-deck study (the default and the
// value backfilled onto every pre-SEKEL-137 row); 'review_all'/'focused' are
// cross-deck sessions started from the study hub.
export type StudySessionKind = 'deck' | 'review_all' | 'focused';

// ─────────────────────────────────────────────────────────────────
// Deck Session (for post-session analytics)
// ─────────────────────────────────────────────────────────────────
export interface DeckSession {
    id: string;
    user_id: string;
    // For cross-deck sessions this is a representative deck; per-review deck
    // attribution lives on reviews.deck_id.
    deck_id: string;
    status: SessionStatus;
    kind: StudySessionKind;
    // Deck scope for cross-deck sessions: 'all' | 'plan'. NULL for single-deck.
    scope: 'all' | 'plan' | null;
    // JSON-encoded weak-system key array for focused sessions; NULL otherwise.
    system_keys: string | null;
    started_at: string;
    completed_at: string | null;
    created_at: string;
}

export type DeckSessionInsert =
    Omit<DeckSession, 'id' | 'created_at' | 'completed_at' | 'kind' | 'scope' | 'system_keys'> & {
        completed_at?: string | null;
        // Cross-deck session metadata (SEKEL-137). All three carry DB defaults
        // (kind → 'deck', scope/system_keys → NULL), so they are optional on insert.
        kind?: StudySessionKind;
        scope?: 'all' | 'plan' | null;
        system_keys?: string | null;
    };

// ─────────────────────────────────────────────────────────────────
// Review (history log)
// ─────────────────────────────────────────────────────────────────
export interface Review {
    id: string;
    user_id: string;
    card_id: string;
    rating: Rating;
    review_time: string;
    review_duration_ms: number | null;

    // state before review
    state_before: CardState;
    stability_before: number;
    difficulty_before: number;

    // state after review
    state_after: CardState;
    stability_after: number;
    difficulty_after: number;
    scheduled_days: number;

    // session scoping (for analytics)
    session_id: string | null;
    deck_id: string | null;
    review_index: number | null;

    // anki import metadata
    interval_before: number | null;
    ease_factor_after: number | null;
    review_type: number | null;

    /**
     * Pre-reveal confidence (SEKEL-168): 1 = sure, 0 = unsure, null = not
     * asked. A tag for calibration feedback only; FSRS never reads it.
     * Optional on the type: older rows/payloads lack it.
     */
    confidence?: number | null;

    created_at: string;
}

export type ReviewInsert = Omit<Review, 'id' | 'created_at' | 'interval_before' | 'ease_factor_after' | 'review_type'> & { interval_before?: number | null; ease_factor_after?: number | null; review_type?: number | null };

// ─────────────────────────────────────────────────────────────────
// Media (imported from .apkg)
// ─────────────────────────────────────────────────────────────────
export interface Media {
    id: string;
    user_id: string;
    filename: string;
    file_path: string;
    file_hash: string;
    file_size: number | null;
    mime_type: string | null;
    import_id?: string | null;
    created_at: string;
}

export type MediaInsert = Omit<Media, 'id' | 'created_at'>;
export type MediaUpdate = Partial<Omit<Media, 'id' | 'user_id' | 'created_at'>>;

// ─────────────────────────────────────────────────────────────────
// Session Analytics (payload for post-session charts)
// ─────────────────────────────────────────────────────────────────
export interface RetentionTrendPoint {
    reviewIndex: number;
    retentionRate: number;
}

export interface RatingDistributionItem {
    rating: Rating;
    count: number;
    percent: number;
}

export interface CardClassificationLabel {
    systemLabel: string;
    topicLabel: string | null;
    splitWeight: number;
}

export interface TopForgottenCard {
    cardId: string;
    lapseCount: number;
    frontPreview?: string | null;
    classifications?: CardClassificationLabel[];
}

export interface TimeByRatingItem {
    rating: Rating;
    averageMs: number;
    count: number;
}

export interface SlowestCard {
    cardId: string;
    durationMs: number;
    frontPreview: string | null;
}

export interface SessionAnalytics {
    retentionTrend: RetentionTrendPoint[];
    ratingDistribution: RatingDistributionItem[];
    lapseStats: {
        lapseCount: number;
        lapseRate: number;
        totalReviews: number;
        topForgottenCards: TopForgottenCard[];
        missedCardIds: string[];
    };
    timeStats?: {
        averageTimeMs: number;
        timeByRating: TimeByRatingItem[];
        slowestCards: SlowestCard[];
    };
}

// ─────────────────────────────────────────────────────────────────
// Statistics Types (for dedicated statistics page)
// ─────────────────────────────────────────────────────────────────

export interface TodaySummary {
    totalReviews: number;
    againCount: number;
    newCount: number;
    learnCount: number;
    reviewCount: number;
    relearnCount: number;
    totalTimeMs: number;
}

export interface CardCountsByMaturity {
    newCount: number;
    learningCount: number;
    youngCount: number;
    matureCount: number;
}

export interface RetentionByMaturity {
    youngRetention: number | null;
    matureRetention: number | null;
    overallRetention: number | null;
}

// ─────────────────────────────────────────────────────────────────
// Missed Card Statistics (topic breakdown + trend)
// ─────────────────────────────────────────────────────────────────

export type DateRangeDays = 7 | 30 | 90 | null; // null = All time

export interface MissedTopicRow {
    topicKey: string;
    topicLabel: string;
    missCount: number;
    totalReviewsInTopic: number;
    missRate: number; // 0–100
}

export interface MissedSystemBreakdown {
    systemKey: string;
    systemLabel: string;
    missCount: number;
    totalReviewsInSystem: number;
    missRate: number; // 0–100
    topics: MissedTopicRow[];
}

export interface MissedCardStats {
    systems: MissedSystemBreakdown[];
    unclassifiedMissCount: number;
    totalMissCount: number;
    dateRangeDays: DateRangeDays;
}

export interface MissRateTrendPoint {
    date: string; // YYYY-MM-DD (daily) or YYYY-Www (weekly for all-time)
    totalReviews: number;
    missCount: number;
    missRate: number; // 0–100
}

// ─────────────────────────────────────────────────────────────────
// Draft Card (AI-generated, not yet in a deck)
// ─────────────────────────────────────────────────────────────────
export interface DraftCard {
    id: string;
    user_id: string;
    front: string;
    back: string;
    source: string | null;
    /** Card format the draft was generated as (SEKEL-165); null = basic. */
    format?: CardFormat | null;
    source_doc_name?: string | null;
    source_ref?: string | null;
    source_excerpt?: string | null;
    created_at: string;
    updated_at?: string | null;
}

export type DraftCardInsert = Pick<DraftCard, 'front' | 'back'> & {
    source?: string | null;
    format?: CardFormat | null;
    source_doc_name?: string | null;
    source_ref?: string | null;
    source_excerpt?: string | null;
    /** Restoring a rejected draft (undo) keeps its id and creation time. */
    id?: string;
    created_at?: string;
};

// ─────────────────────────────────────────────────────────────────
// Question bank (SEKEL-172): multiple-choice questions + attempts
// ─────────────────────────────────────────────────────────────────
export type QuestionStatus = 'draft' | 'active';
export type QuestionDifficulty = 'easy' | 'medium' | 'hard';
/** tutor: feedback after each answer; exam: timed, feedback at the end; pretest: guess first, then feedback. */
export type QuestionMode = 'tutor' | 'exam' | 'pretest';

export interface Question {
    id: string;
    user_id: string;
    /** Null while the question is a draft awaiting review. */
    deck_id: string | null;
    status: QuestionStatus;
    stem: string;
    /** 4–5 options, plain text. */
    choices: string[];
    correct_index: number;
    explanation: string | null;
    /** One line per choice: why it is right / wrong (same length as choices). */
    rationales: string[] | null;
    difficulty: QuestionDifficulty | null;
    /** The tested idea in a few words; "Make this a card" uses it. */
    concept: string | null;
    exam_key: string | null;
    system_key: string | null;
    tags: string[];
    flagged: boolean;
    source_doc_name: string | null;
    source_ref: string | null;
    source_excerpt: string | null;
    created_at: string;
    updated_at: string;
}

export type QuestionInsert = Pick<Question, 'stem' | 'choices' | 'correct_index'> & Partial<Pick<Question,
    'deck_id' | 'status' | 'explanation' | 'rationales' | 'difficulty' | 'concept' | 'exam_key' | 'system_key'
    | 'tags' | 'source_doc_name' | 'source_ref' | 'source_excerpt'>> & {
    /** Restoring a rejected draft (undo) keeps its id and creation time. */
    id?: string;
    created_at?: string;
};

export interface QuestionAttempt {
    id: string;
    user_id: string;
    question_id: string;
    /** Null: left unanswered when a timed block ran out. */
    chosen_index: number | null;
    correct: boolean;
    time_ms: number | null;
    mode: QuestionMode;
    block_id: string | null;
    created_at: string;
}

export type QuestionAttemptInsert = Pick<QuestionAttempt, 'question_id' | 'chosen_index' | 'mode'> & {
    time_ms?: number | null;
    block_id?: string | null;
    created_at?: string;
};

// ─────────────────────────────────────────────────────────────────
// User Profile
// ─────────────────────────────────────────────────────────────────
export interface UserProfile {
    id: string;
    first_name: string | null;
    last_name: string | null;
    role: string | null;
    medical_school: string | null;
    degree_track: string | null;
    exam: string | null;
    target_date: string | null;
    language: string;
    avatar_url: string | null;
    location: string | null;
    theme_preference: 'light' | 'dark' | 'system' | 'red' | 'purple' | 'pink' | 'turquoise';
    flip_animation: boolean;
    card_style: boolean;
    visual_card_size: 'compact' | 'default' | 'large' | 'full';
    notifications_enabled: boolean;
    reminder_times: string[];
    background_url: string | null;
    daily_limits_enabled: boolean;
    daily_new_limit: number;
    daily_review_limit: number;
    max_answer_seconds: number;
    show_timer: boolean;
    auto_advance_on_timeout: boolean;
    intelligence_enabled: boolean;
    onboarded_at: string | null;
    /**
     * Small per-user UI state that follows the user between computers
     * (SEKEL-157; see apps/desktop/src/lib/uiState.ts). Optional: absent on
     * servers without the column yet.
     */
    ui_state?: Record<string, unknown> | null;
    created_at: string;
    updated_at: string;
}

// ─────────────────────────────────────────────────────────────────
// Feedback
// ─────────────────────────────────────────────────────────────────
export type FeedbackType = 'bug' | 'feature_request' | 'question' | 'other';

export interface Feedback {
    id: string;
    user_id: string;
    type: FeedbackType;
    summary: string;
    areas: string[];
    description: string;
    screenshot_url: string | null;
    desired_fix: string | null;
    os: string | null;
    mac_chip: string | null;
    app_version: string | null;
    ticket_number: number;
    created_at: string;
}

export type FeedbackInsert = Omit<Feedback, 'id' | 'ticket_number' | 'created_at'>;

// ─────────────────────────────────────────────────────────────────
// Cloud Backup Snapshot
// Metadata pointer to a full SQLite copy in the private `sekel-backups`
// bucket. Bytes live in Storage at {user_id}/{id}.sqlite; this row is the
// queryable index for the restore UI and the generational pruning job.
// ─────────────────────────────────────────────────────────────────
export type BackupGeneration = 'daily' | 'weekly' | 'monthly';

export interface BackupSnapshot {
    id: string;
    user_id: string;
    created_at: string;
    generation: BackupGeneration;
    size_bytes: number;
    storage_path: string;
    review_count_at_snapshot: number | null;
    app_version: string | null;
}

export type BackupSnapshotInsert = Omit<BackupSnapshot, 'id' | 'created_at' | 'generation'> & {
    generation?: BackupGeneration;
};
