/**
 * Ordered array of migration SQL strings.
 * Each entry is applied once, tracked by index in the schema_version table.
 * To add a new migration, append a new string to this array — never edit existing entries.
 */
/**
 * Sync capture triggers (the SEKEL-167 UPSERT form) for a table keyed by a
 * UUID `id` and owned via `user_id`. Used by tables added after SEKEL-167.
 */
function captureTriggers(table: string): string {
    const one = (suffix: 'ai' | 'au' | 'ad', event: string, ref: 'NEW' | 'OLD', op: 'upsert' | 'delete') => `
    DROP TRIGGER IF EXISTS sync_${table}_${suffix};
    CREATE TRIGGER sync_${table}_${suffix} AFTER ${event} ON ${table}
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND ${ref}.id IS NOT NULL AND ${ref}.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('${table}', ${ref}.id, ${ref}.user_id, '${op}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;`;
    return one('ai', 'INSERT', 'NEW', 'upsert') + one('au', 'UPDATE', 'NEW', 'upsert') + one('ad', 'DELETE', 'OLD', 'delete');
}

export const MIGRATIONS: string[] = [
    // Migration 001 — initial schema
    `
    CREATE TABLE IF NOT EXISTS note_types (
        id             TEXT PRIMARY KEY,
        user_id        TEXT NOT NULL,
        name           TEXT NOT NULL,
        fields         TEXT NOT NULL DEFAULT '[]',
        card_templates TEXT NOT NULL DEFAULT '[]',
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_note_types_user_id ON note_types(user_id);

    CREATE TABLE IF NOT EXISTS decks (
        id           TEXT PRIMARY KEY,
        user_id      TEXT NOT NULL,
        name         TEXT NOT NULL,
        description  TEXT,
        fsrs_enabled INTEGER NOT NULL DEFAULT 1,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
    );
    `,
    // Migration 002 — deck enhancements: algorithm, parent_id, anki_id
    `
    ALTER TABLE decks ADD COLUMN algorithm TEXT NOT NULL DEFAULT 'fsrs';
    UPDATE decks SET algorithm = CASE WHEN fsrs_enabled = 1 THEN 'fsrs' ELSE 'sm2' END;
    ALTER TABLE decks DROP COLUMN fsrs_enabled;
    ALTER TABLE decks ADD COLUMN parent_id TEXT REFERENCES decks(id);
    ALTER TABLE decks ADD COLUMN anki_id INTEGER;
    CREATE INDEX IF NOT EXISTS idx_decks_user_id ON decks(user_id);

    CREATE TABLE IF NOT EXISTS notes (
        id           TEXT PRIMARY KEY,
        user_id      TEXT NOT NULL,
        deck_id      TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
        note_type_id TEXT NOT NULL REFERENCES note_types(id),
        fields       TEXT NOT NULL DEFAULT '{}',
        tags         TEXT NOT NULL DEFAULT '[]',
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notes_deck_id ON notes(deck_id);
    CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id);

    CREATE TABLE IF NOT EXISTS cards (
        id             TEXT PRIMARY KEY,
        user_id        TEXT NOT NULL,
        note_id        TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        template_index INTEGER NOT NULL DEFAULT 0,
        state          TEXT NOT NULL DEFAULT 'new',
        due            TEXT NOT NULL,
        stability      REAL NOT NULL DEFAULT 0,
        difficulty     REAL NOT NULL DEFAULT 0,
        elapsed_days   INTEGER NOT NULL DEFAULT 0,
        scheduled_days INTEGER NOT NULL DEFAULT 0,
        reps           INTEGER NOT NULL DEFAULT 0,
        lapses         INTEGER NOT NULL DEFAULT 0,
        last_review    TEXT,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cards_note_id ON cards(note_id);
    CREATE INDEX IF NOT EXISTS idx_cards_user_id ON cards(user_id);
    CREATE INDEX IF NOT EXISTS idx_cards_due ON cards(due);
    CREATE INDEX IF NOT EXISTS idx_cards_state ON cards(state);

    CREATE TABLE IF NOT EXISTS reviews (
        id                 TEXT PRIMARY KEY,
        user_id            TEXT NOT NULL,
        card_id            TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
        rating             TEXT NOT NULL,
        review_time        TEXT NOT NULL,
        review_duration_ms INTEGER,
        state_before       TEXT NOT NULL,
        stability_before   REAL NOT NULL,
        difficulty_before  REAL NOT NULL,
        state_after        TEXT NOT NULL,
        stability_after    REAL NOT NULL,
        difficulty_after   REAL NOT NULL,
        scheduled_days     INTEGER NOT NULL,
        session_id         TEXT,
        deck_id            TEXT,
        review_index       INTEGER,
        created_at         TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reviews_user_id ON reviews(user_id);
    CREATE INDEX IF NOT EXISTS idx_reviews_card_id ON reviews(card_id);
    CREATE INDEX IF NOT EXISTS idx_reviews_review_time ON reviews(review_time);
    CREATE INDEX IF NOT EXISTS idx_reviews_session_id ON reviews(session_id);

    CREATE TABLE IF NOT EXISTS deck_sessions (
        id           TEXT PRIMARY KEY,
        user_id      TEXT NOT NULL,
        deck_id      TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
        status       TEXT NOT NULL DEFAULT 'in_progress',
        started_at   TEXT NOT NULL,
        completed_at TEXT,
        created_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_deck_sessions_user_id ON deck_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_deck_sessions_deck_id ON deck_sessions(deck_id);

    CREATE TABLE IF NOT EXISTS card_drafts (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL,
        front      TEXT NOT NULL,
        back       TEXT NOT NULL,
        source     TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_card_drafts_user_id ON card_drafts(user_id);

    CREATE TABLE IF NOT EXISTS user_profiles (
        id               TEXT PRIMARY KEY,
        first_name       TEXT,
        last_name        TEXT,
        role             TEXT,
        medical_school   TEXT,
        degree_track     TEXT,
        exam             TEXT,
        target_date      TEXT,
        language         TEXT NOT NULL DEFAULT 'en',
        avatar_url       TEXT,
        location         TEXT,
        theme_preference TEXT NOT NULL DEFAULT 'system',
        flip_animation   INTEGER NOT NULL DEFAULT 1,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_metadata (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    `,
    // Migration 003 — note enhancements: anki_id, anki_guid
    `
    ALTER TABLE notes ADD COLUMN anki_id INTEGER;
    ALTER TABLE notes ADD COLUMN anki_guid TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_anki_guid ON notes(anki_guid) WHERE anki_guid IS NOT NULL;
    `,
    // Migration 004 — note_type enhancements: anki_id
    `
    ALTER TABLE note_types ADD COLUMN anki_id INTEGER;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_note_types_anki_id ON note_types(user_id, anki_id) WHERE anki_id IS NOT NULL;
    `,
    // Migration 005 — card enhancements: anki_id, ease_factor
    `
    ALTER TABLE cards ADD COLUMN anki_id INTEGER;
    ALTER TABLE cards ADD COLUMN ease_factor INTEGER;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cards_anki_id ON cards(user_id, anki_id) WHERE anki_id IS NOT NULL;
    `,
    // Migration 006 — review enhancements: interval_before, ease_factor_after, review_type
    `
    ALTER TABLE reviews ADD COLUMN interval_before INTEGER;
    ALTER TABLE reviews ADD COLUMN ease_factor_after INTEGER;
    ALTER TABLE reviews ADD COLUMN review_type INTEGER;
    `,
    // Migration 007 — media table for .apkg imported files
    `
    CREATE TABLE IF NOT EXISTS media (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL,
        filename   TEXT NOT NULL,
        file_path  TEXT NOT NULL,
        file_hash  TEXT NOT NULL,
        file_size  INTEGER,
        mime_type  TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_media_user_filename ON media(user_id, filename);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_media_user_file_hash ON media(user_id, file_hash);
    `,
    // Migration 008 — media import_id for batch tracking and cleanup
    `
    ALTER TABLE media ADD COLUMN import_id TEXT;
    `,
    // Migration 009 — anki_meta JSON columns for full Anki round-trip fidelity
    `
    ALTER TABLE note_types ADD COLUMN anki_meta TEXT;
    ALTER TABLE notes      ADD COLUMN anki_meta TEXT;
    ALTER TABLE cards      ADD COLUMN anki_meta TEXT;
    ALTER TABLE decks      ADD COLUMN anki_meta TEXT;
    `,
    // Migration 010 — time_travel_log for tracking redistribution events
    `
    CREATE TABLE IF NOT EXISTS time_travel_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        triggered_at TEXT NOT NULL,
        overdue_count INTEGER NOT NULL,
        window_days INTEGER NOT NULL,
        daily_target INTEGER NOT NULL
    );
    `,
    // Migration 011 — blueprint tables for exam-aware study scheduling
    `
    CREATE TABLE IF NOT EXISTS blueprint_exams (
        id         INTEGER PRIMARY KEY,
        exam_key   TEXT UNIQUE NOT NULL,
        label      TEXT NOT NULL,
        source_url TEXT,
        version    TEXT,
        updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blueprint_systems (
        id         INTEGER PRIMARY KEY,
        exam_id    INTEGER NOT NULL REFERENCES blueprint_exams(id),
        system_key TEXT NOT NULL,
        label      TEXT NOT NULL,
        weight_min REAL,
        weight_max REAL,
        UNIQUE(exam_id, system_key)
    );
    CREATE INDEX IF NOT EXISTS idx_blueprint_systems_exam_id ON blueprint_systems(exam_id);

    CREATE TABLE IF NOT EXISTS blueprint_topics (
        id              INTEGER PRIMARY KEY,
        system_id       INTEGER NOT NULL REFERENCES blueprint_systems(id),
        topic_key       TEXT NOT NULL,
        label           TEXT NOT NULL,
        physician_task  TEXT,
        relative_weight REAL,
        UNIQUE(system_id, topic_key)
    );
    CREATE INDEX IF NOT EXISTS idx_blueprint_topics_system_id ON blueprint_topics(system_id);

    CREATE TABLE IF NOT EXISTS card_classifications (
        id            INTEGER PRIMARY KEY,
        card_id       TEXT NOT NULL REFERENCES cards(id),
        exam_id       INTEGER NOT NULL REFERENCES blueprint_exams(id),
        system_id     INTEGER REFERENCES blueprint_systems(id),
        topic_id      INTEGER REFERENCES blueprint_topics(id),
        confidence    REAL,
        split_weight  REAL NOT NULL DEFAULT 1.0,
        classified_at TEXT NOT NULL,
        model_version TEXT,
        UNIQUE(card_id, exam_id, system_id)
    );
    CREATE INDEX IF NOT EXISTS idx_card_classifications_card_id ON card_classifications(card_id);
    CREATE INDEX IF NOT EXISTS idx_card_classifications_exam_id ON card_classifications(exam_id);

    CREATE TABLE IF NOT EXISTS user_exam_profiles (
        id           INTEGER PRIMARY KEY,
        user_id      TEXT NOT NULL,
        exam_id      INTEGER NOT NULL REFERENCES blueprint_exams(id),
        exam_date    TEXT NOT NULL,
        is_primary   INTEGER DEFAULT 1,
        session_mode TEXT NOT NULL DEFAULT 'auto',
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_exam_profiles_user_id ON user_exam_profiles(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_user_exam_profiles_user_exam ON user_exam_profiles(user_id, exam_id);
    `,
    // Migration 012 — add last_notified_threshold to user_exam_profiles
    `
    ALTER TABLE user_exam_profiles ADD COLUMN last_notified_threshold REAL;
    `,
    // Migration 013 — recreate card_classifications with ON DELETE CASCADE on card_id
    // and fix decks.parent_id self-reference to CASCADE
    `
    CREATE TABLE IF NOT EXISTS card_classifications_new (
        id            INTEGER PRIMARY KEY,
        card_id       TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
        exam_id       INTEGER NOT NULL REFERENCES blueprint_exams(id),
        system_id     INTEGER REFERENCES blueprint_systems(id),
        topic_id      INTEGER REFERENCES blueprint_topics(id),
        confidence    REAL,
        split_weight  REAL NOT NULL DEFAULT 1.0,
        classified_at TEXT NOT NULL,
        model_version TEXT,
        UNIQUE(card_id, exam_id, system_id)
    );
    INSERT INTO card_classifications_new SELECT * FROM card_classifications;
    DROP TABLE card_classifications;
    ALTER TABLE card_classifications_new RENAME TO card_classifications;
    CREATE INDEX IF NOT EXISTS idx_card_classifications_card_id ON card_classifications(card_id);
    CREATE INDEX IF NOT EXISTS idx_card_classifications_exam_id ON card_classifications(exam_id);
    `,
    // Migration 014 — align blueprint taxonomy with official USMLE Step 1 Content Outline (2025)
    // Restructures 12 placeholder systems into 11 official NBME organ-system categories with
    // correct weight ranges. Merges: respiratory+renal-urinary, reproductive+endocrine.
    // Renames: hematopoietic-lymphoreticular, musculoskeletal-skin-connective, multisystem-general,
    //          biostats-epi, neurology-special-senses, behavioral-social.
    // Creates: human-development. Moves topics across systems accordingly.
    // All statements are no-ops on empty blueprint tables (fresh install handled by seedBlueprints).
    `
    UPDATE blueprint_systems
        SET system_key = 'blood-lymphoreticular-immune',
            label      = 'Blood & Lymphoreticular/Immune Systems',
            weight_min = 9, weight_max = 13
        WHERE system_key = 'hematopoietic-lymphoreticular';

    UPDATE blueprint_systems
        SET system_key = 'musculoskeletal-skin-subcutaneous',
            label      = 'Musculoskeletal, Skin & Subcutaneous Tissue',
            weight_min = 8, weight_max = 12
        WHERE system_key = 'musculoskeletal-skin-connective';

    UPDATE blueprint_systems
        SET system_key = 'multisystem',
            label      = 'Multisystem Processes & Disorders',
            weight_min = 8, weight_max = 12
        WHERE system_key = 'multisystem-general';

    UPDATE blueprint_systems
        SET system_key = 'biostatistics-epidemiology',
            label      = 'Biostatistics & Epidemiology/Population Health',
            weight_min = 4, weight_max = 6
        WHERE system_key = 'biostats-epi';

    UPDATE blueprint_systems SET weight_min = 7, weight_max = 11 WHERE system_key = 'cardiovascular';
    UPDATE blueprint_systems SET weight_min = 6, weight_max = 10 WHERE system_key = 'gastrointestinal';

    UPDATE blueprint_systems
        SET system_key = 'behavioral-health-nervous-special-senses',
            label      = 'Behavioral Health & Nervous Systems/Special Senses',
            weight_min = 10, weight_max = 14
        WHERE system_key = 'neurology-special-senses';

    DELETE FROM card_classifications
        WHERE id IN (
            SELECT cc_old.id FROM card_classifications cc_old
            JOIN blueprint_topics bt ON bt.id = cc_old.topic_id
            JOIN blueprint_systems bs ON bs.id = bt.system_id
            WHERE bt.topic_key IN ('behavioral-science', 'substance-use', 'psychopharmacology')
              AND bs.system_key = 'behavioral-social'
              AND EXISTS (
                SELECT 1 FROM card_classifications cc_new
                WHERE cc_new.card_id = cc_old.card_id
                  AND cc_new.exam_id = cc_old.exam_id
                  AND cc_new.system_id = (
                    SELECT id FROM blueprint_systems
                    WHERE system_key = 'behavioral-health-nervous-special-senses' LIMIT 1
                  )
              )
        );

    UPDATE card_classifications
        SET system_id = (
            SELECT id FROM blueprint_systems
            WHERE system_key = 'behavioral-health-nervous-special-senses' LIMIT 1
        )
        WHERE topic_id IN (
            SELECT bt.id FROM blueprint_topics bt
            JOIN blueprint_systems bs ON bs.id = bt.system_id
            WHERE bt.topic_key IN ('behavioral-science', 'substance-use', 'psychopharmacology')
              AND bs.system_key = 'behavioral-social'
        );

    UPDATE blueprint_topics
        SET system_id = (
            SELECT id FROM blueprint_systems
            WHERE system_key = 'behavioral-health-nervous-special-senses' LIMIT 1
        )
        WHERE topic_key IN ('behavioral-science', 'substance-use', 'psychopharmacology')
          AND system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'behavioral-social' LIMIT 1
          );

    INSERT INTO blueprint_systems (exam_id, system_key, label, weight_min, weight_max)
        SELECT DISTINCT exam_id, 'human-development', 'Human Development & Aging', 1, 3
        FROM blueprint_systems
        WHERE exam_id = (SELECT id FROM blueprint_exams WHERE exam_key = 'step1' LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM blueprint_systems WHERE system_key = 'human-development')
        LIMIT 1;

    UPDATE card_classifications
        SET system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'human-development' LIMIT 1
        )
        WHERE topic_id = (
            SELECT bt.id FROM blueprint_topics bt
            JOIN blueprint_systems bs ON bs.id = bt.system_id
            WHERE bt.topic_key = 'development-aging' AND bs.system_key = 'behavioral-social'
            LIMIT 1
        );

    UPDATE blueprint_topics
        SET system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'human-development' LIMIT 1
        )
        WHERE topic_key = 'development-aging'
          AND system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'behavioral-social' LIMIT 1
          );

    UPDATE blueprint_topics
        SET label = 'Aging & Geriatrics', relative_weight = 0.30
        WHERE topic_key = 'development-aging'
          AND system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'human-development' LIMIT 1
          );

    INSERT OR IGNORE INTO blueprint_topics (system_id, topic_key, label, physician_task, relative_weight)
        SELECT id, 'prenatal-development', 'Prenatal Development & Congenital Defects',
               'foundational-science', 0.35
        FROM blueprint_systems WHERE system_key = 'human-development' LIMIT 1;

    INSERT OR IGNORE INTO blueprint_topics (system_id, topic_key, label, physician_task, relative_weight)
        SELECT id, 'growth-development', 'Postnatal Growth & Development',
               'foundational-science', 0.35
        FROM blueprint_systems WHERE system_key = 'human-development' LIMIT 1;

    UPDATE blueprint_systems
        SET system_key = 'social-sciences',
            label      = 'Social Sciences',
            weight_min = 6, weight_max = 9
        WHERE system_key = 'behavioral-social';

    UPDATE blueprint_topics
        SET relative_weight = 0.35,
            label           = 'Medical Ethics, Legal, & Patient Safety'
        WHERE topic_key = 'ethics-law'
          AND system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'social-sciences' LIMIT 1
          );

    UPDATE blueprint_topics
        SET relative_weight = 0.25,
            label           = 'Communication & Interpersonal Skills'
        WHERE topic_key = 'communication-systems'
          AND system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'social-sciences' LIMIT 1
          );

    INSERT OR IGNORE INTO blueprint_topics (system_id, topic_key, label, physician_task, relative_weight)
        SELECT id, 'healthcare-policy', 'Healthcare Policy & Systems',
               'health-maintenance', 0.25
        FROM blueprint_systems WHERE system_key = 'social-sciences' LIMIT 1;

    INSERT OR IGNORE INTO blueprint_topics (system_id, topic_key, label, physician_task, relative_weight)
        SELECT id, 'patient-safety', 'Patient Safety & Quality Improvement',
               'health-maintenance', 0.15
        FROM blueprint_systems WHERE system_key = 'social-sciences' LIMIT 1;

    UPDATE blueprint_systems
        SET system_key = 'respiratory-renal-urinary',
            label      = 'Respiratory & Renal/Urinary Systems',
            weight_min = 11, weight_max = 15
        WHERE system_key = 'respiratory';

    DELETE FROM card_classifications
        WHERE system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'renal-urinary' LIMIT 1
          )
          AND EXISTS (
            SELECT 1 FROM card_classifications cc2
            WHERE cc2.card_id = card_classifications.card_id
              AND cc2.exam_id = card_classifications.exam_id
              AND cc2.system_id = (
                SELECT id FROM blueprint_systems WHERE system_key = 'respiratory-renal-urinary' LIMIT 1
              )
          );

    UPDATE card_classifications
        SET system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'respiratory-renal-urinary' LIMIT 1
        )
        WHERE system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'renal-urinary' LIMIT 1
        );

    UPDATE blueprint_topics
        SET system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'respiratory-renal-urinary' LIMIT 1
        )
        WHERE system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'renal-urinary' LIMIT 1
        );

    DELETE FROM blueprint_systems WHERE system_key = 'renal-urinary';

    UPDATE blueprint_systems
        SET system_key = 'reproductive-endocrine',
            label      = 'Reproductive & Endocrine Systems',
            weight_min = 12, weight_max = 16
        WHERE system_key = 'reproductive';

    DELETE FROM card_classifications
        WHERE system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'endocrine' LIMIT 1
          )
          AND EXISTS (
            SELECT 1 FROM card_classifications cc2
            WHERE cc2.card_id = card_classifications.card_id
              AND cc2.exam_id = card_classifications.exam_id
              AND cc2.system_id = (
                SELECT id FROM blueprint_systems WHERE system_key = 'reproductive-endocrine' LIMIT 1
              )
          );

    UPDATE card_classifications
        SET system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'reproductive-endocrine' LIMIT 1
        )
        WHERE system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'endocrine' LIMIT 1
        );

    UPDATE blueprint_topics
        SET system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'reproductive-endocrine' LIMIT 1
        )
        WHERE system_id = (
            SELECT id FROM blueprint_systems WHERE system_key = 'endocrine' LIMIT 1
        );

    DELETE FROM blueprint_systems WHERE system_key = 'endocrine';
    `,
    // Migration 015 — plan mode: daily limit columns and plan state on local user_profiles
    // daily_new_limit / daily_review_limit mirror the Supabase profile values locally so the
    // plan service (main process) can read and temporarily override them without a Supabase call.
    // plan_recommended_new_per_day stores the last computed plan rate for rebalance detection.
    // plan_generated_at is the ISO timestamp when the plan was last computed.
    // plan_override_expires_at is set to tomorrow-midnight when a one-session override is active.
    `
    ALTER TABLE user_profiles ADD COLUMN daily_new_limit INTEGER DEFAULT 20;
    ALTER TABLE user_profiles ADD COLUMN daily_review_limit INTEGER DEFAULT 200;
    ALTER TABLE user_profiles ADD COLUMN plan_recommended_new_per_day INTEGER;
    ALTER TABLE user_profiles ADD COLUMN plan_generated_at TEXT;
    ALTER TABLE user_profiles ADD COLUMN plan_override_expires_at TEXT;
    `,

    // Migration 016 — plans table (multi-plan model)
    // Each plan is an explicit user-committed record with a full PlanResult snapshot.
    // cards_per_day  = the number the user chose to commit to.
    // suggested_per_day = what computePlan recommended at creation time.
    // snapshot       = JSON-serialised PlanResult (the full computed data at commit time).
    // status         = 'active' | 'archived'.
    // activated_at   = when this plan became active (differs from created_at on reactivation).
    `
    CREATE TABLE plans (
        id               TEXT PRIMARY KEY,
        user_id          TEXT NOT NULL,
        exam_key         TEXT NOT NULL,
        name             TEXT NOT NULL,
        cards_per_day    INTEGER NOT NULL,
        suggested_per_day INTEGER NOT NULL,
        snapshot         TEXT NOT NULL,
        status           TEXT NOT NULL DEFAULT 'active',
        activated_at     TEXT NOT NULL,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL
    );
    CREATE INDEX idx_plans_user_status ON plans(user_id, status);
    CREATE INDEX idx_plans_user_exam   ON plans(user_id, exam_key);
    `,

    // Migration 017 — deck-level scope filter on plans
    // deck_filter stores a JSON array of deck IDs the plan was scoped to.
    // NULL means "all decks" (no filter applied).
    `ALTER TABLE plans ADD COLUMN deck_filter TEXT;`,

    // Migration 018 — add FK constraint on reviews.session_id
    // SQLite doesn't support ALTER TABLE ADD CONSTRAINT, so we recreate the table.
    // Orphaned session_id values (pointing at deleted deck_sessions) are set to NULL
    // before the data copy so the new FK constraint is satisfied immediately.
    `
    CREATE TABLE IF NOT EXISTS reviews_new (
        id                 TEXT PRIMARY KEY,
        user_id            TEXT NOT NULL,
        card_id            TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
        rating             TEXT NOT NULL,
        review_time        TEXT NOT NULL,
        review_duration_ms INTEGER,
        state_before       TEXT NOT NULL,
        stability_before   REAL NOT NULL,
        difficulty_before  REAL NOT NULL,
        state_after        TEXT NOT NULL,
        stability_after    REAL NOT NULL,
        difficulty_after   REAL NOT NULL,
        scheduled_days     INTEGER NOT NULL,
        session_id         TEXT REFERENCES deck_sessions(id) ON DELETE SET NULL,
        deck_id            TEXT,
        review_index       INTEGER,
        created_at         TEXT NOT NULL,
        interval_before    INTEGER,
        ease_factor_after  INTEGER,
        review_type        INTEGER
    );
    INSERT INTO reviews_new
        SELECT
            id, user_id, card_id, rating, review_time, review_duration_ms,
            state_before, stability_before, difficulty_before,
            state_after, stability_after, difficulty_after,
            scheduled_days,
            CASE WHEN session_id IN (SELECT id FROM deck_sessions) THEN session_id ELSE NULL END,
            deck_id, review_index, created_at,
            interval_before, ease_factor_after, review_type
        FROM reviews;
    DROP TABLE reviews;
    ALTER TABLE reviews_new RENAME TO reviews;
    CREATE INDEX IF NOT EXISTS idx_reviews_user_id    ON reviews(user_id);
    CREATE INDEX IF NOT EXISTS idx_reviews_card_id    ON reviews(card_id);
    CREATE INDEX IF NOT EXISTS idx_reviews_review_time ON reviews(review_time);
    CREATE INDEX IF NOT EXISTS idx_reviews_session_id ON reviews(session_id);
    `,
    // Migration 036 — reconcile orphaned active plans
    // Archives any plan still marked active whose owning user has no primary
    // exam profile, or whose exam_key doesn't match the user's current primary
    // exam. Companion JS pass (cleanupOrphanPlanDeckFilters) prunes deleted
    // deck UUIDs from plans.deck_filter at every boot.
    `
    UPDATE plans
       SET status = 'archived',
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE status = 'active'
       AND NOT EXISTS (
           SELECT 1 FROM user_exam_profiles uep
           JOIN blueprint_exams be ON be.id = uep.exam_id
           WHERE uep.user_id = plans.user_id
             AND uep.is_primary = 1
             AND be.exam_key = plans.exam_key
       );
    `,
    // Migration — AI card format tracking. Nullable: pre-existing rows and
    // imported Anki notes keep `format` NULL. CHECK constraint omitted on the
    // SQLite side; the IPC validation layer enforces the allowed set.
    `
    ALTER TABLE notes ADD COLUMN format TEXT;
    `,
    // Migration — cross-deck study sessions (SEKEL-137). Type a session and
    // record its scope so a review-all / focused session that spans decks can
    // still live in deck_sessions. We deliberately use ADD COLUMN (not a table
    // rebuild): reviews.session_id has an FK to deck_sessions with ON DELETE
    // SET NULL, and DROP TABLE under the migration runner's `foreign_keys = ON`
    // transaction would null session_id on every historical review. deck_id
    // stays NOT NULL — cross-deck sessions store a representative deck; per-deck
    // analytics come from reviews.deck_id, which each review carries itself.
    `
    ALTER TABLE deck_sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'deck';
    ALTER TABLE deck_sessions ADD COLUMN scope TEXT;
    ALTER TABLE deck_sessions ADD COLUMN system_keys TEXT;
    `,
    // Migration — scope Anki note-guid uniqueness to the user (SEKEL-145).
    // Migration 003 made notes.anki_guid unique across ALL users, so a second
    // local account importing the same shared deck aborted with
    // "UNIQUE constraint failed: notes.anki_guid". Rows that satisfied the
    // global index trivially satisfy the per-user one.
    `
    DROP INDEX IF EXISTS idx_notes_anki_guid;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_user_anki_guid
        ON notes(user_id, anki_guid) WHERE anki_guid IS NOT NULL;
    `,
    // Migration — repair due dates of Anki review cards imported before
    // SEKEL-145. The importer treated Anki's review due (days since the
    // collection's creation, col.crt) as days since 2006-01-01, so those cards
    // came in years overdue. col.crt was never stored, so the due is rebuilt
    // from the imported Anki review log instead (rows with no session and an
    // Anki review_type): latest scheduling review (learn/review/relearn/
    // filtered with a positive interval) + its interval. Manual/rescheduled
    // entries (types 4/5) are ignored — their interval isn't the due offset.
    // Only cards carrying the old formula's exact signature are touched:
    // Anki-imported, review state, never reviewed in Sekel (last_review NULL —
    // the old importer always wrote NULL and any Sekel review sets it), and a
    // due at exactly midnight UTC. last_review is backfilled from the same log.
    // Learning-state cards are left alone (their dues were either correct or
    // already in the past, i.e. due now).
    `
    UPDATE cards
       SET due = (
               SELECT strftime('%Y-%m-%dT%H:%M:%fZ', r.review_time, '+' || r.scheduled_days || ' days')
                 FROM reviews r
                WHERE r.card_id = cards.id
                  AND r.session_id IS NULL
                  AND r.review_type IN (0, 1, 2, 3)
                  AND r.scheduled_days > 0
                ORDER BY r.review_time DESC
                LIMIT 1
           ),
           last_review = (
               SELECT MAX(r.review_time)
                 FROM reviews r
                WHERE r.card_id = cards.id
                  AND r.session_id IS NULL
                  AND r.review_type IN (0, 1, 2, 3)
           ),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE anki_id IS NOT NULL
       AND state = 'review'
       AND last_review IS NULL
       AND due LIKE '____-__-__T00:00:00.000Z'
       AND EXISTS (
               SELECT 1 FROM reviews r
                WHERE r.card_id = cards.id
                  AND r.session_id IS NULL
                  AND r.review_type IN (0, 1, 2, 3)
                  AND r.scheduled_days > 0
           );
    `,
    // Migration — persist FSRS learning-step position (SEKEL-153). ts-fsrs v5
    // tracks which (re)learning step a card is on in card.learning_steps; it
    // was never stored, so every load restarted at step 0 and a learning card
    // rated Good was re-scheduled to the same 10-minute step forever (only
    // Easy graduated it). Existing learning cards start from step 0.
    `
    ALTER TABLE cards ADD COLUMN learning_steps INTEGER NOT NULL DEFAULT 0;
    `,
    // Migration — sync groundwork (SEKEL-158). Every user-owned table gets
    // what row-level cloud sync needs:
    //   • card_classifications.user_id — scoping was only implied through
    //     cards; backfilled from the owning card.
    //   • time_travel_log.user_id + sync_id — the log had no owner and an
    //     install-local INTEGER id. Old rows are attributed to the only user
    //     when a single account has cards on this machine (otherwise left
    //     NULL, i.e. never synced); sync_id is a fresh UUID v4.
    //   • card_drafts.updated_at / deck_sessions.updated_at — the two tables
    //     edited in place without one.
    `
    ALTER TABLE card_classifications ADD COLUMN user_id TEXT;
    UPDATE card_classifications
       SET user_id = (SELECT c.user_id FROM cards c WHERE c.id = card_classifications.card_id);
    CREATE INDEX IF NOT EXISTS idx_card_classifications_user_id ON card_classifications(user_id);

    ALTER TABLE time_travel_log ADD COLUMN user_id TEXT;
    ALTER TABLE time_travel_log ADD COLUMN sync_id TEXT;
    UPDATE time_travel_log
       SET user_id = (SELECT MIN(user_id) FROM cards)
     WHERE (SELECT COUNT(DISTINCT user_id) FROM cards) = 1;
    UPDATE time_travel_log
       SET sync_id = lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4'
                  || substr(lower(hex(randomblob(2))), 2) || '-'
                  || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-'
                  || lower(hex(randomblob(6)));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_time_travel_log_sync_id ON time_travel_log(sync_id);

    ALTER TABLE card_drafts ADD COLUMN updated_at TEXT;
    UPDATE card_drafts SET updated_at = created_at;

    ALTER TABLE deck_sessions ADD COLUMN updated_at TEXT;
    UPDATE deck_sessions SET updated_at = COALESCE(completed_at, started_at, created_at);
    `,
    // Migration — cloud sync change capture (SEKEL-157, supabase-sync.md).
    //   • sync_outbox: one row per changed record (coalesced by table + key)
    //     waiting to be pushed; written only by the triggers below.
    //   • sync_inbox: pulled server rows waiting to be applied locally.
    //   • sync_state: capture (off until sync is first enabled on this device
    //     — the initial upload enqueues everything that existed before) and
    //     applying (on while pulled rows are written, so they don't echo back).
    // Triggers cover every write path, including imports, time travel and FK
    // cascades. The trigger list mirrors main/sync/tables.ts; a later spec
    // change needs a new migration, never an edit here.
    `
    CREATE TABLE IF NOT EXISTS sync_outbox (
        table_name TEXT NOT NULL,
        row_id     TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        op         TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
        changed_at TEXT NOT NULL,
        attempts   INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        PRIMARY KEY (table_name, row_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_outbox_user ON sync_outbox(user_id, attempts);

    -- Applied in (deleted, ord, seq) order: upserts parents-first (ord = the
    -- table's rank), then tombstones children-first (ord = -rank).
    CREATE TABLE IF NOT EXISTS sync_inbox (
        user_id    TEXT NOT NULL,
        seq        INTEGER NOT NULL,
        table_name TEXT NOT NULL,
        row        TEXT NOT NULL,
        deleted    INTEGER NOT NULL,
        ord        INTEGER NOT NULL,
        attempts   INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        PRIMARY KEY (user_id, seq)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_inbox_order ON sync_inbox(user_id, deleted, ord, seq);

    CREATE TABLE IF NOT EXISTS sync_state (
        id       INTEGER PRIMARY KEY CHECK (id = 1),
        capture  INTEGER NOT NULL DEFAULT 0,
        applying INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO sync_state (id, capture, applying) VALUES (1, 0, 0);
    CREATE TRIGGER IF NOT EXISTS sync_note_types_ai AFTER INSERT ON note_types
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('note_types', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_note_types_au AFTER UPDATE ON note_types
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('note_types', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_note_types_ad AFTER DELETE ON note_types
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('note_types', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_decks_ai AFTER INSERT ON decks
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('decks', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_decks_au AFTER UPDATE ON decks
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('decks', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_decks_ad AFTER DELETE ON decks
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('decks', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_notes_ai AFTER INSERT ON notes
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('notes', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_notes_au AFTER UPDATE ON notes
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('notes', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_notes_ad AFTER DELETE ON notes
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('notes', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_cards_ai AFTER INSERT ON cards
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('cards', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_cards_au AFTER UPDATE ON cards
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('cards', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_cards_ad AFTER DELETE ON cards
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('cards', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_deck_sessions_ai AFTER INSERT ON deck_sessions
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('deck_sessions', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_deck_sessions_au AFTER UPDATE ON deck_sessions
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('deck_sessions', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_deck_sessions_ad AFTER DELETE ON deck_sessions
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('deck_sessions', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_reviews_ai AFTER INSERT ON reviews
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('reviews', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_reviews_au AFTER UPDATE ON reviews
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('reviews', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_reviews_ad AFTER DELETE ON reviews
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('reviews', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_card_drafts_ai AFTER INSERT ON card_drafts
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_drafts', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_card_drafts_au AFTER UPDATE ON card_drafts
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_drafts', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_card_drafts_ad AFTER DELETE ON card_drafts
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_drafts', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_media_ai AFTER INSERT ON media
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('media', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_media_au AFTER UPDATE ON media
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('media', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_media_ad AFTER DELETE ON media
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('media', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_plans_ai AFTER INSERT ON plans
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('plans', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_plans_au AFTER UPDATE ON plans
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('plans', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_plans_ad AFTER DELETE ON plans
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('plans', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_user_exam_profiles_ai AFTER INSERT ON user_exam_profiles
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.user_id || ':' || NEW.exam_id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('user_exam_profiles', NEW.user_id || ':' || NEW.exam_id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_user_exam_profiles_au AFTER UPDATE ON user_exam_profiles
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.user_id || ':' || NEW.exam_id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('user_exam_profiles', NEW.user_id || ':' || NEW.exam_id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_user_exam_profiles_ad AFTER DELETE ON user_exam_profiles
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.user_id || ':' || OLD.exam_id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('user_exam_profiles', OLD.user_id || ':' || OLD.exam_id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_card_classifications_ai AFTER INSERT ON card_classifications
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.card_id || ':' || NEW.exam_id IS NOT NULL AND COALESCE(NEW.user_id, (SELECT c.user_id FROM cards c WHERE c.id = NEW.card_id)) IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_classifications', NEW.card_id || ':' || NEW.exam_id, COALESCE(NEW.user_id, (SELECT c.user_id FROM cards c WHERE c.id = NEW.card_id)), 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_card_classifications_au AFTER UPDATE ON card_classifications
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.card_id || ':' || NEW.exam_id IS NOT NULL AND COALESCE(NEW.user_id, (SELECT c.user_id FROM cards c WHERE c.id = NEW.card_id)) IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_classifications', NEW.card_id || ':' || NEW.exam_id, COALESCE(NEW.user_id, (SELECT c.user_id FROM cards c WHERE c.id = NEW.card_id)), 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_card_classifications_ad AFTER DELETE ON card_classifications
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.card_id || ':' || OLD.exam_id IS NOT NULL AND COALESCE(OLD.user_id, (SELECT c.user_id FROM cards c WHERE c.id = OLD.card_id)) IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_classifications', OLD.card_id || ':' || OLD.exam_id, COALESCE(OLD.user_id, (SELECT c.user_id FROM cards c WHERE c.id = OLD.card_id)), 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_time_travel_log_ai AFTER INSERT ON time_travel_log
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.sync_id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('time_travel_log', NEW.sync_id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_time_travel_log_au AFTER UPDATE ON time_travel_log
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.sync_id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('time_travel_log', NEW.sync_id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS sync_time_travel_log_ad AFTER DELETE ON time_travel_log
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.sync_id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT OR REPLACE INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('time_travel_log', OLD.sync_id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    `,
    // Migration — retire the fake SM-2 option (SEKEL-159). Decks marked 'sm2'
    // were never scheduled by SM-2: the study screen showed a single "Next"
    // button that rated every card Good through FSRS. Card state is already
    // FSRS state, so only the deck flag changes. Users who had such a deck get
    // a one-time notice about the 4-button grading (sync_metadata key read by
    // fetchFsrsGradingNotice). updated_at is bumped so the change wins over
    // the cloud copy; the sync triggers queue it for push when sync is on.
    `
    INSERT OR REPLACE INTO sync_metadata (key, value)
        SELECT 'fsrs_grading_notice:' || user_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          FROM decks WHERE algorithm <> 'fsrs' GROUP BY user_id;
    UPDATE decks SET algorithm = 'fsrs', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE algorithm <> 'fsrs';
    `,
    // Migration — card triage (SEKEL-162). Cards can be fixed or set aside
    // without leaving a study session:
    //   • suspended    — 1 keeps the card out of every queue and count until unsuspended.
    //   • buried_until — UTC ISO instant (the next local day start when buried);
    //                    the card is out of queues until then. NULL = not buried.
    //   • flag         — 0 none, 1–7 Anki's flag colours (red, orange, green,
    //                    blue, pink, turquoise, purple).
    //   • is_leech     — 1 once the card lapsed LEECH_LAPSE_THRESHOLD times.
    // Anki imports kept the original queue in anki_meta: a card suspended in
    // Anki (queue -1) was still served here; it is suspended now. Cards that
    // already lapsed 6+ times are leeches. updated_at is bumped so the change
    // wins over the cloud copy; the sync triggers queue it when sync is on.
    `
    ALTER TABLE cards ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE cards ADD COLUMN buried_until TEXT;
    ALTER TABLE cards ADD COLUMN flag INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE cards ADD COLUMN is_leech INTEGER NOT NULL DEFAULT 0;
    UPDATE cards SET suspended = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE anki_meta IS NOT NULL AND json_valid(anki_meta)
       AND json_extract(anki_meta, '$.queue') = -1;
    UPDATE cards SET is_leech = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE lapses >= 6;
    CREATE INDEX IF NOT EXISTS idx_cards_suspended ON cards(suspended);
    `,
    // Migration — curated, source-linked AI cards (SEKEL-165).
    //   • notes.source_doc_name / source_ref / source_excerpt — where an AI
    //     card came from: the document's name, a JSON locator
    //     ({ page?, slide?, chunk?, start?, end? }, offsets into the chunk) and
    //     a ≤600-char excerpt shown in the study "Source" popover.
    //   • card_drafts gets the same three columns plus format, so a cloze /
    //     multiple-choice draft keeps its shape when it's accepted into a deck.
    // All nullable: hand-made and imported cards simply have no source.
    `
    ALTER TABLE notes ADD COLUMN source_doc_name TEXT;
    ALTER TABLE notes ADD COLUMN source_ref TEXT;
    ALTER TABLE notes ADD COLUMN source_excerpt TEXT;
    ALTER TABLE card_drafts ADD COLUMN format TEXT;
    ALTER TABLE card_drafts ADD COLUMN source_doc_name TEXT;
    ALTER TABLE card_drafts ADD COLUMN source_ref TEXT;
    ALTER TABLE card_drafts ADD COLUMN source_excerpt TEXT;
    `,
    // Migration — sync outbox triggers as UPSERTs (SEKEL-167). The capture
    // triggers of migration 26 used INSERT OR REPLACE, but a trigger's conflict
    // clause is overridden by the statement that fires it — and SQLite runs FK
    // actions (ON DELETE SET NULL / CASCADE) as ABORT. Deleting a deck right
    // after a study session cascades to its deck_sessions, whose ON DELETE SET
    // NULL on reviews.session_id UPDATEs reviews that were already queued; the
    // REPLACE became ABORT and the delete failed with
    // "UNIQUE constraint failed: sync_outbox.table_name, sync_outbox.row_id".
    // An UPSERT's DO UPDATE is not a conflict-resolution algorithm, so it is
    // never overridden. It keeps REPLACE's semantics: the newest operation wins,
    // attempts/last_error reset, and the row moves to a new, higher rowid (so
    // removeEntries by rowid can't drop a change made while a push was in flight).
    `
    DROP TRIGGER IF EXISTS sync_note_types_ai;
    CREATE TRIGGER sync_note_types_ai AFTER INSERT ON note_types
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('note_types', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_note_types_au;
    CREATE TRIGGER sync_note_types_au AFTER UPDATE ON note_types
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('note_types', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_note_types_ad;
    CREATE TRIGGER sync_note_types_ad AFTER DELETE ON note_types
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('note_types', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_decks_ai;
    CREATE TRIGGER sync_decks_ai AFTER INSERT ON decks
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('decks', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_decks_au;
    CREATE TRIGGER sync_decks_au AFTER UPDATE ON decks
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('decks', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_decks_ad;
    CREATE TRIGGER sync_decks_ad AFTER DELETE ON decks
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('decks', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_notes_ai;
    CREATE TRIGGER sync_notes_ai AFTER INSERT ON notes
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('notes', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_notes_au;
    CREATE TRIGGER sync_notes_au AFTER UPDATE ON notes
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('notes', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_notes_ad;
    CREATE TRIGGER sync_notes_ad AFTER DELETE ON notes
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('notes', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_cards_ai;
    CREATE TRIGGER sync_cards_ai AFTER INSERT ON cards
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('cards', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_cards_au;
    CREATE TRIGGER sync_cards_au AFTER UPDATE ON cards
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('cards', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_cards_ad;
    CREATE TRIGGER sync_cards_ad AFTER DELETE ON cards
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('cards', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_deck_sessions_ai;
    CREATE TRIGGER sync_deck_sessions_ai AFTER INSERT ON deck_sessions
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('deck_sessions', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_deck_sessions_au;
    CREATE TRIGGER sync_deck_sessions_au AFTER UPDATE ON deck_sessions
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('deck_sessions', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_deck_sessions_ad;
    CREATE TRIGGER sync_deck_sessions_ad AFTER DELETE ON deck_sessions
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('deck_sessions', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_reviews_ai;
    CREATE TRIGGER sync_reviews_ai AFTER INSERT ON reviews
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('reviews', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_reviews_au;
    CREATE TRIGGER sync_reviews_au AFTER UPDATE ON reviews
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('reviews', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_reviews_ad;
    CREATE TRIGGER sync_reviews_ad AFTER DELETE ON reviews
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('reviews', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_card_drafts_ai;
    CREATE TRIGGER sync_card_drafts_ai AFTER INSERT ON card_drafts
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_drafts', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_card_drafts_au;
    CREATE TRIGGER sync_card_drafts_au AFTER UPDATE ON card_drafts
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_drafts', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_card_drafts_ad;
    CREATE TRIGGER sync_card_drafts_ad AFTER DELETE ON card_drafts
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_drafts', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_media_ai;
    CREATE TRIGGER sync_media_ai AFTER INSERT ON media
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('media', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_media_au;
    CREATE TRIGGER sync_media_au AFTER UPDATE ON media
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('media', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_media_ad;
    CREATE TRIGGER sync_media_ad AFTER DELETE ON media
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('media', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_plans_ai;
    CREATE TRIGGER sync_plans_ai AFTER INSERT ON plans
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('plans', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_plans_au;
    CREATE TRIGGER sync_plans_au AFTER UPDATE ON plans
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('plans', NEW.id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_plans_ad;
    CREATE TRIGGER sync_plans_ad AFTER DELETE ON plans
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('plans', OLD.id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_user_exam_profiles_ai;
    CREATE TRIGGER sync_user_exam_profiles_ai AFTER INSERT ON user_exam_profiles
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.user_id || ':' || NEW.exam_id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('user_exam_profiles', NEW.user_id || ':' || NEW.exam_id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_user_exam_profiles_au;
    CREATE TRIGGER sync_user_exam_profiles_au AFTER UPDATE ON user_exam_profiles
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.user_id || ':' || NEW.exam_id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('user_exam_profiles', NEW.user_id || ':' || NEW.exam_id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_user_exam_profiles_ad;
    CREATE TRIGGER sync_user_exam_profiles_ad AFTER DELETE ON user_exam_profiles
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.user_id || ':' || OLD.exam_id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('user_exam_profiles', OLD.user_id || ':' || OLD.exam_id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_card_classifications_ai;
    CREATE TRIGGER sync_card_classifications_ai AFTER INSERT ON card_classifications
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.card_id || ':' || NEW.exam_id IS NOT NULL AND COALESCE(NEW.user_id, (SELECT c.user_id FROM cards c WHERE c.id = NEW.card_id)) IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_classifications', NEW.card_id || ':' || NEW.exam_id, COALESCE(NEW.user_id, (SELECT c.user_id FROM cards c WHERE c.id = NEW.card_id)), 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_card_classifications_au;
    CREATE TRIGGER sync_card_classifications_au AFTER UPDATE ON card_classifications
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.card_id || ':' || NEW.exam_id IS NOT NULL AND COALESCE(NEW.user_id, (SELECT c.user_id FROM cards c WHERE c.id = NEW.card_id)) IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_classifications', NEW.card_id || ':' || NEW.exam_id, COALESCE(NEW.user_id, (SELECT c.user_id FROM cards c WHERE c.id = NEW.card_id)), 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_card_classifications_ad;
    CREATE TRIGGER sync_card_classifications_ad AFTER DELETE ON card_classifications
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.card_id || ':' || OLD.exam_id IS NOT NULL AND COALESCE(OLD.user_id, (SELECT c.user_id FROM cards c WHERE c.id = OLD.card_id)) IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('card_classifications', OLD.card_id || ':' || OLD.exam_id, COALESCE(OLD.user_id, (SELECT c.user_id FROM cards c WHERE c.id = OLD.card_id)), 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_time_travel_log_ai;
    CREATE TRIGGER sync_time_travel_log_ai AFTER INSERT ON time_travel_log
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.sync_id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('time_travel_log', NEW.sync_id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_time_travel_log_au;
    CREATE TRIGGER sync_time_travel_log_au AFTER UPDATE ON time_travel_log
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND NEW.sync_id IS NOT NULL AND NEW.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('time_travel_log', NEW.sync_id, NEW.user_id, 'upsert', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    DROP TRIGGER IF EXISTS sync_time_travel_log_ad;
    CREATE TRIGGER sync_time_travel_log_ad AFTER DELETE ON time_travel_log
        WHEN (SELECT capture = 1 AND applying = 0 FROM sync_state WHERE id = 1) AND OLD.sync_id IS NOT NULL AND OLD.user_id IS NOT NULL
    BEGIN
        INSERT INTO sync_outbox (table_name, row_id, user_id, op, changed_at)
        VALUES ('time_travel_log', OLD.sync_id, OLD.user_id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT (table_name, row_id) DO UPDATE SET rowid = (SELECT MAX(rowid) FROM sync_outbox) + 1,
            user_id = excluded.user_id, op = excluded.op, changed_at = excluded.changed_at, attempts = 0, last_error = NULL;
    END;
    `,
    // Migration — pre-reveal confidence (SEKEL-168). When "Ask how sure I am
    // before revealing" is on, the study screen asks Sure / Unsure before the
    // answer shows. The answer lands on the review row it belongs to:
    //   • confidence — 1 sure, 0 unsure, NULL not asked (setting off, or Space
    //                  revealed without choosing). It never feeds FSRS; the
    //                  4-button grade still schedules the card.
    // Same row as the review, so Undo (which deletes the row) removes it too.
    `
    ALTER TABLE reviews ADD COLUMN confidence INTEGER;
    `,
    // Migration — "Why?" after a miss (SEKEL-171). AI explanations cached per
    // note so repeated misses don't call the AI again. Local only: never
    // synced (no sync triggers) — they're regenerable. Keyed by locale and a
    // hash of the text that was explained, so an edited card or a reversed
    // template gets its own row. Cascades with the note.
    `
    CREATE TABLE IF NOT EXISTS note_explanations (
        note_id            TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        locale             TEXT NOT NULL,
        content_hash       TEXT NOT NULL,
        hint               TEXT NOT NULL,
        explanation        TEXT NOT NULL,
        grounded           INTEGER NOT NULL DEFAULT 0,
        has_source         INTEGER NOT NULL DEFAULT 0,
        unsupported_reason TEXT,
        created_at         TEXT NOT NULL,
        PRIMARY KEY (note_id, locale, content_hash)
    );
    `,
    // Migration — question bank (SEKEL-172). Multiple-choice questions are
    // their own table, not a note type: a question has a stem, 4–5 choices,
    // one correct index, an explanation and a rationale per choice, and it is
    // answered (attempts), not scheduled (no FSRS state).
    //   • questions.status — 'draft' (AI output awaiting curated review; no
    //     deck yet) or 'active' (in the bank, deck_id set).
    //   • choices / rationales — JSON arrays of the same length.
    //   • concept — the tested idea in a few words; "Make this a card" uses
    //     it as the card's question.
    //   • exam_key / system_key — optional blueprint system for breakdowns.
    //   • flagged — "flag for review" from a question block.
    //   • source_* — the same source link cards carry (SEKEL-165).
    // question_attempts records each answer: chosen_index NULL = unanswered
    // when a timed block ran out; mode 'pretest' | 'tutor' | 'exam'; block_id
    // groups one block. Both sync like notes (capture triggers below); pushes
    // wait until the server reports the tables (sync hello `tables`).
    `
    CREATE TABLE IF NOT EXISTS questions (
        id              TEXT PRIMARY KEY,
        user_id         TEXT NOT NULL,
        deck_id         TEXT REFERENCES decks(id) ON DELETE CASCADE,
        status          TEXT NOT NULL DEFAULT 'active',
        stem            TEXT NOT NULL,
        choices         TEXT NOT NULL DEFAULT '[]',
        correct_index   INTEGER NOT NULL,
        explanation     TEXT,
        rationales      TEXT,
        difficulty      TEXT,
        concept         TEXT,
        exam_key        TEXT,
        system_key      TEXT,
        tags            TEXT NOT NULL DEFAULT '[]',
        flagged         INTEGER NOT NULL DEFAULT 0,
        source_doc_name TEXT,
        source_ref      TEXT,
        source_excerpt  TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_questions_user_status ON questions(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_questions_deck ON questions(deck_id);

    CREATE TABLE IF NOT EXISTS question_attempts (
        id            TEXT PRIMARY KEY,
        user_id       TEXT NOT NULL,
        question_id   TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        chosen_index  INTEGER,
        correct       INTEGER NOT NULL DEFAULT 0,
        time_ms       INTEGER,
        mode          TEXT NOT NULL,
        block_id      TEXT,
        created_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_question_attempts_user_time ON question_attempts(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_question_attempts_question ON question_attempts(question_id);
    ` + captureTriggers('questions') + captureTriggers('question_attempts'),
];
