import * as Sentry from '@sentry/electron/renderer';
import { contextBridge, ipcRenderer } from 'electron';
import type { AIGenerationOptions, ExplainCardPayload, RegenerateCardPayload } from './types/electron';

Sentry.init({
    dsn: 'https://cacb0014cc3c9ce493a71a738929f415@o4511351709171712.ingest.us.sentry.io/4511351710285824',
    environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    release: __APP_VERSION__,
});

contextBridge.exposeInMainWorld('electronAPI', {
    // ── Static system info ───────────────────────────────────────────────
    // Resolved once at preload load. process.platform is one of the few
    // primitives available in sandboxed preload contexts. Renderer maps
    // this to a friendly label at use time.
    platform: process.platform,

    // ── Deep linking (sekel:// URLs from email-confirmation, password reset, etc.) ──
    deepLink: {
        // Returns the URL the app was launched with, if any. Cleared on read.
        getInitial: () => ipcRenderer.invoke('deep-link:get-initial') as Promise<string | null>,
        // Subscribe to deep links delivered while the app is already running.
        on: (cb: (url: string) => void) => {
            const listener = (_event: unknown, url: string) => cb(url);
            ipcRenderer.on('deep-link', listener);
            return () => ipcRenderer.removeListener('deep-link', listener);
        },
    },
    generateCards: (text: string, count?: number, language?: string, options?: AIGenerationOptions) => ipcRenderer.invoke('generate-cards', text, count, language, options),
    generateCardsFromContext: (summary: string, content: string, count: number, language?: string, options?: AIGenerationOptions, chunks?: Array<{ id: number; text: string }>) => ipcRenderer.invoke('generate-cards-from-context', { summary, content, count, language, options, chunks }),
    regenerateCard: (payload: RegenerateCardPayload) => ipcRenderer.invoke('regenerate-card', payload),
    // "Why?" after a miss (SEKEL-171): a cached or freshly generated explanation.
    explainCard: (payload: ExplainCardPayload) => ipcRenderer.invoke('ai:explainCard', payload),
    onAIProgress: (cb: (progress: { phase: 'chunking' | 'generating' | 'refining' | 'done'; current: number; total: number }) => void) => {
        const listener = (_event: unknown, progress: { phase: 'chunking' | 'generating' | 'refining' | 'done'; current: number; total: number }) => cb(progress);
        ipcRenderer.on('ai-progress', listener);
        return () => ipcRenderer.removeListener('ai-progress', listener);
    },
    parseDocument: (file: { name: string, buffer?: ArrayBuffer, url?: string, type: string, language?: string }) => ipcRenderer.invoke('parse-document', file),
    generateSummary: (documents: Record<string, string>, language?: string) => ipcRenderer.invoke('generate-summary', documents, language),
    getSupabaseConfig: () => ipcRenderer.invoke('get-supabase-config'),

    import: {
        selectFile:    () => ipcRenderer.invoke('import:select-file'),
        processApkg:   (filePath: string) => ipcRenderer.invoke('import:process-apkg', filePath),
        getSummary:    (args: { dbFilePath: string; mediaMap: Record<string, string>; mediaFilePaths: string[]; userId: string; tempDir: string }) =>
                           ipcRenderer.invoke('import:get-summary', args),
        confirmImport: (payload: unknown) => ipcRenderer.invoke('import:confirm', payload),
        cancel:        (tempDir: string) => ipcRenderer.invoke('import:cancel', tempDir),
        cleanup:       (tempDir: string) => ipcRenderer.invoke('import:cleanup', tempDir),
        onImportProgress: (cb: (progress: unknown) => void) => {
            const listener = (_event: unknown, progress: unknown) => cb(progress);
            ipcRenderer.on('import:progress', listener);
            return () => ipcRenderer.removeListener('import:progress', listener);
        },
    },

    notify: {
        configure: (config: { userId: string; enabled: boolean; reminderTimes: string[]; planCue?: { cue: string | null; cueText: string | null } | null }) =>
            ipcRenderer.invoke('notify:configure', config),
        streak: (userId: string) => ipcRenderer.invoke('notify:streak', userId),
        thresholdShift: (userId: string) => ipcRenderer.invoke('notify:threshold-shift', userId),
        show: (title: string, body: string) => ipcRenderer.invoke('notify:show', { title, body }),
        setLanguage: (language: string) => ipcRenderer.invoke('notify:setLanguage', language),
        sessionActive: (active: boolean) => ipcRenderer.invoke('notify:sessionActive', active),
    },

    db: {
        // Decks
        fetchDecks:            (userId: string) => ipcRenderer.invoke('db:fetchDecks', userId),
        fetchDeck:             (id: string) => ipcRenderer.invoke('db:fetchDeck', id),
        createDeck:            (deck: unknown) => ipcRenderer.invoke('db:createDeck', deck),
        updateDeck:            (id: string, updates: unknown) => ipcRenderer.invoke('db:updateDeck', id, updates),
        deleteDeck:            (id: string) => ipcRenderer.invoke('db:deleteDeck', id),
        deleteDecks:           (ids: string[]) => ipcRenderer.invoke('db:deleteDecks', ids),
        fetchFsrsGradingNotice: (userId: string) => ipcRenderer.invoke('db:fetchFsrsGradingNotice', userId),
        clearFsrsGradingNotice: (userId: string) => ipcRenderer.invoke('db:clearFsrsGradingNotice', userId),
        fetchDeckStats:        (deckId: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number, planScope?: unknown) => ipcRenderer.invoke('db:fetchDeckStats', deckId, userId, dailyNewLimit, dailyReviewLimit, planScope),
        fetchAllDueCardsCount: (userId: string, dailyNewLimit?: number, dailyReviewLimit?: number) => ipcRenderer.invoke('db:fetchAllDueCardsCount', userId, dailyNewLimit, dailyReviewLimit),
        fetchGlobalRetention:  (userId: string, days?: number) => ipcRenderer.invoke('db:fetchGlobalRetention', userId, days),
        fetchDeckRetentionBatch: (deckIds: string[], userId: string, days?: number) => ipcRenderer.invoke('db:fetchDeckRetentionBatch', deckIds, userId, days),
        // Statistics
        fetchTodaySummary:         (userId: string) => ipcRenderer.invoke('db:fetchTodaySummary', userId),
        fetchCardCountsByMaturity: (userId: string, deckId?: string) => ipcRenderer.invoke('db:fetchCardCountsByMaturity', userId, deckId),
        fetchRetentionByMaturity:  (userId: string, days?: number) => ipcRenderer.invoke('db:fetchRetentionByMaturity', userId, days),
        fetchTrueRetention:        (userId: string, months?: number) => ipcRenderer.invoke('db:fetchTrueRetention', userId, months),
        fetchDueForecast:          (userId: string, days?: number) => ipcRenderer.invoke('db:fetchDueForecast', userId, days),
        fetchConfidenceCalibration: (userId: string, days?: number) => ipcRenderer.invoke('db:fetchConfidenceCalibration', userId, days),
        simulateRetentionWorkload: (userId: string, retentions: number[], opts?: { newPerDay?: number; days?: number; w?: number[] | null }) => ipcRenderer.invoke('db:simulateRetentionWorkload', userId, retentions, opts),
        fetchSessionClassificationBreakdown: (sessionId: string) => ipcRenderer.invoke('db:fetchSessionClassificationBreakdown', sessionId),
        fetchMissedCardStats:      (userId: string, examKey: string, days: number | null) => ipcRenderer.invoke('db:fetchMissedCardStats', userId, examKey, days),
        fetchMissRateTrend:        (userId: string, days: number | null) => ipcRenderer.invoke('db:fetchMissRateTrend', userId, days),
        getIntelligenceSummary:    (userId: string) => ipcRenderer.invoke('db:get-intelligence-summary', userId),
        // Cards
        fetchDueCards:         (deckId: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number, examKey?: string, planScope?: unknown) => ipcRenderer.invoke('db:fetchDueCards', deckId, userId, dailyNewLimit, dailyReviewLimit, examKey, planScope),
        fetchDueCardsFocused:  (deckId: string, systemKeys: string[], examKey: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number) => ipcRenderer.invoke('db:fetchDueCardsFocused', deckId, systemKeys, examKey, userId, dailyNewLimit, dailyReviewLimit),
        fetchDueCardsCrossDeck: (userId: string, deckIds: string[] | null, dailyNewLimit?: number, dailyReviewLimit?: number, examKey?: string, globalNewLimit?: number) => ipcRenderer.invoke('db:fetchDueCardsCrossDeck', userId, deckIds, dailyNewLimit, dailyReviewLimit, examKey, globalNewLimit),
        fetchDueCardsFocusedCrossDeck: (userId: string, deckIds: string[] | null, systemKeys: string[], examKey: string, dailyNewLimit?: number, dailyReviewLimit?: number) => ipcRenderer.invoke('db:fetchDueCardsFocusedCrossDeck', userId, deckIds, systemKeys, examKey, dailyNewLimit, dailyReviewLimit),
        fetchAllCardsForStudy: (deckId: string, limit?: number) => ipcRenderer.invoke('db:fetchAllCardsForStudy', deckId, limit),
        fetchCardsByIds:       (userId: string, cardIds: string[]) => ipcRenderer.invoke('db:fetchCardsByIds', userId, cardIds),
        countDueInWindow:      (userId: string, deckIds: string[] | null, fromISO: string, toISO: string) => ipcRenderer.invoke('db:countDueInWindow', userId, deckIds, fromISO, toISO),
        updateCardTriage:      (userId: string, cardIds: string[], patch: unknown) => ipcRenderer.invoke('db:updateCardTriage', userId, cardIds, patch),
        unsuspendDeck:         (userId: string, deckId: string) => ipcRenderer.invoke('db:unsuspendDeck', userId, deckId),
        fetchAllCardsForDeck:  (deckId: string) => ipcRenderer.invoke('db:fetchAllCardsForDeck', deckId),
        updateCardAfterReview: (cardId: string, updates: unknown) => ipcRenderer.invoke('db:updateCardAfterReview', cardId, updates),
        createCard:            (card: unknown) => ipcRenderer.invoke('db:createCard', card),
        fetchCardsByNote:      (noteId: string) => ipcRenderer.invoke('db:fetchCardsByNote', noteId),
        // Notes
        fetchNotesByDeck:      (deckId: string) => ipcRenderer.invoke('db:fetchNotesByDeck', deckId),
        searchNotes:           (userId: string, query: string, limit?: number) => ipcRenderer.invoke('db:searchNotes', userId, query, limit),
        createNote:            (note: unknown) => ipcRenderer.invoke('db:createNote', note),
        updateNote:            (id: string, updates: unknown) => ipcRenderer.invoke('db:updateNote', id, updates),
        deleteNote:            (id: string) => ipcRenderer.invoke('db:deleteNote', id),
        deleteAllCardsInDeck:  (deckId: string) => ipcRenderer.invoke('db:deleteAllCardsInDeck', deckId),
        createNoteWithCards:   (note: unknown, templateCount?: number) => ipcRenderer.invoke('db:createNoteWithCards', note, templateCount),
        // Note Types
        fetchNoteTypes:        (userId: string) => ipcRenderer.invoke('db:fetchNoteTypes', userId),
        createNoteType:        (noteType: unknown) => ipcRenderer.invoke('db:createNoteType', noteType),
        // Reviews
        insertReview:          (params: unknown) => ipcRenderer.invoke('db:insertReview', params),
        deleteReview:          (reviewId: string, userId: string) => ipcRenderer.invoke('db:deleteReview', reviewId, userId),
        recordReview:          (cardId: string, updates: unknown, review: unknown) => ipcRenderer.invoke('db:recordReview', cardId, updates, review),
        undoReview:            (cardId: string, revert: unknown, reviewId: string | null, userId: string) => ipcRenderer.invoke('db:undoReview', cardId, revert, reviewId, userId),
        fetchUserReviewHistory: (userId: string, days?: number) => ipcRenderer.invoke('db:fetchUserReviewHistory', userId, days),
        // Sessions
        createDeckSession:     (userId: string, deckId: string) => ipcRenderer.invoke('db:createDeckSession', userId, deckId),
        createStudySession:    (userId: string, kind: 'deck' | 'review_all' | 'focused', representativeDeckId: string, scope: 'all' | 'plan' | null, systemKeys: string[] | null) => ipcRenderer.invoke('db:createStudySession', userId, kind, representativeDeckId, scope, systemKeys),
        completeDeckSession:   (sessionId: string) => ipcRenderer.invoke('db:completeDeckSession', sessionId),
        abandonOpenSessions:         (userId: string) => ipcRenderer.invoke('db:abandonOpenSessions', userId),
        fetchBulkClassifiedCardCount: (deckIds: string[]) => ipcRenderer.invoke('db:fetchBulkClassifiedCardCount', deckIds),
        fetchSessionAnalytics: (sessionId: string) => ipcRenderer.invoke('db:fetchSessionAnalytics', sessionId),
        createDeckFromMissedCards: (userId: string, deckName: string, cardIds: string[]) =>
            ipcRenderer.invoke('db:createDeckFromMissedCards', { userId, deckName, cardIds }),
        // Drafts
        fetchDrafts:           (userId: string) => ipcRenderer.invoke('db:fetchDrafts', userId),
        saveDraft:             (userId: string, draft: unknown) => ipcRenderer.invoke('db:saveDraft', userId, draft),
        updateDraft:           (id: string, updates: unknown) => ipcRenderer.invoke('db:updateDraft', id, updates),
        deleteDraft:           (id: string) => ipcRenderer.invoke('db:deleteDraft', id),
        clearDrafts:           (userId: string) => ipcRenderer.invoke('db:clearDrafts', userId),
        saveDrafts:            (userId: string, drafts: unknown) => ipcRenderer.invoke('db:saveDrafts', userId, drafts),
        deleteDrafts:          (userId: string, ids: string[]) => ipcRenderer.invoke('db:deleteDrafts', userId, ids),
        acceptDrafts:          (userId: string, ids: string[], deckId: string) => ipcRenderer.invoke('db:acceptDrafts', userId, ids, deckId),
        createSampleDeck:      (userId: string, sampleId: string, language: string) => ipcRenderer.invoke('db:createSampleDeck', userId, sampleId, language),
        fetchNoteSource:       (noteId: string) => ipcRenderer.invoke('db:fetchNoteSource', noteId),
        // Export
        exportDeck:            (deckId: string, userId: string) => ipcRenderer.invoke('db:exportDeck', deckId, userId),
        getExportableCardCount: (deckId: string) => ipcRenderer.invoke('db:getExportableCardCount', deckId),
        exportSekel:           (userId: string, deckId: string | null, includeMedia: boolean) => ipcRenderer.invoke('db:exportSekel', userId, deckId, includeMedia),
        getSekelImportSummary: (filePath: string) => ipcRenderer.invoke('db:getSekelImportSummary', filePath),
        importSekel:           (filePath: string, userId: string) => ipcRenderer.invoke('db:importSekel', filePath, userId),
        // Media
        saveMediaFile:         (params: { buffer: ArrayBuffer; filename: string; userId: string; mimeType: string }) =>
                                   ipcRenderer.invoke('db:saveMediaFile', params),
        // Time Travel
        timeTravelPreview:     (userId: string, daysBack: number) => ipcRenderer.invoke('db:timeTravelPreview', userId, daysBack),
        timeTravelExecute:     (userId: string, daysBack: number) => ipcRenderer.invoke('db:timeTravelExecute', userId, daysBack),
        // Deletion Log
        getDeletedItems:       () => ipcRenderer.invoke('db:getDeletedItems'),
        // Integrity
        checkIntegrity:        () => ipcRenderer.invoke('db:checkIntegrity'),
    },

    // Question bank (SEKEL-172).
    questions: {
        generate:         (payload: unknown) => ipcRenderer.invoke('questions:generate', payload),
        save:             (userId: string, questions: unknown) => ipcRenderer.invoke('questions:save', userId, questions),
        list:             (userId: string, status: 'draft' | 'active') => ipcRenderer.invoke('questions:list', userId, status),
        acceptDrafts:     (userId: string, ids: string[], deckId: string) => ipcRenderer.invoke('questions:acceptDrafts', userId, ids, deckId),
        delete:           (userId: string, ids: string[]) => ipcRenderer.invoke('questions:delete', userId, ids),
        setFlag:          (userId: string, id: string, flagged: boolean) => ipcRenderer.invoke('questions:setFlag', userId, id, flagged),
        buildBlock:       (userId: string, opts: unknown) => ipcRenderer.invoke('questions:buildBlock', userId, opts),
        recordAttempts:   (userId: string, attempts: unknown) => ipcRenderer.invoke('questions:recordAttempts', userId, attempts),
        summary:          (userId: string) => ipcRenderer.invoke('questions:summary', userId),
        history:          (userId: string, days: number | null) => ipcRenderer.invoke('questions:history', userId, days),
        findRelatedCards: (userId: string, questionId: string) => ipcRenderer.invoke('questions:findRelatedCards', userId, questionId),
    },

    yield: {
        classifyCard:  (cardId: string, examKey: string) =>
            ipcRenderer.invoke('yield:classify-card', cardId, examKey),
        classifyBatch: (cardIds: string[], examKey: string, force?: boolean, options?: { skipRelevanceCheck?: boolean }) =>
            ipcRenderer.invoke('yield:classify-batch', cardIds, examKey, force, options),
        clearDeckClassifications: (deckId: string, examKey: string) =>
            ipcRenderer.invoke('yield:clear-deck-classifications', deckId, examKey),
        getScores:     (examKey: string, cardIds?: string[]) =>
            ipcRenderer.invoke('yield:get-scores', examKey, cardIds),
        getExplanation: (cardId: string, examKey: string) =>
            ipcRenderer.invoke('yield:get-explanation', cardId, examKey),
        buildSessionQueue: (userId: string, examKey: string, limit?: number) =>
            ipcRenderer.invoke('yield:build-session-queue', userId, examKey, limit),
        getDeckClassificationCount: (deckId: string, examKey: string) =>
            ipcRenderer.invoke('yield:getDeckClassificationCount', deckId, examKey),
        getDeckYieldMix: (deckIds: string[], examKey: string) =>
            ipcRenderer.invoke('yield:getDeckYieldMix', deckIds, examKey),
    },

    backup: {
        list:           () => ipcRenderer.invoke('backup:list'),
        create:         () => ipcRenderer.invoke('backup:create'),
        restore:        (filename: string) => ipcRenderer.invoke('backup:restore', filename),
        delete:         (filename: string) => ipcRenderer.invoke('backup:delete', filename),
        getTotalSize:   () => ipcRenderer.invoke('backup:getTotalSize'),
        restart:        () => ipcRenderer.invoke('backup:restart'),
        onCreated: (cb: (info: unknown) => void) => {
            const listener = (_event: unknown, info: unknown) => cb(info);
            ipcRenderer.on('backup:created', listener);
            return () => ipcRenderer.removeListener('backup:created', listener);
        },
        onOpenRestore: (cb: () => void) => {
            const listener = () => cb();
            ipcRenderer.on('backup:open-restore', listener);
            return () => ipcRenderer.removeListener('backup:open-restore', listener);
        },
    },

    cloudBackup: {
        // Push/clear the Supabase session so main can write snapshots as the user.
        setSession:   (session: { userId: string; accessToken: string; refreshToken: string; expiresAt?: number } | null) =>
                          ipcRenderer.invoke('cloudBackup:setSession', session),
        clearSession: () => ipcRenderer.invoke('cloudBackup:clearSession'),
        // Cheap per-review ping — increments the counter, snapshots at threshold.
        requestCheck: (reviewDelta?: number) => ipcRenderer.invoke('cloudBackup:requestCheck', reviewDelta),
        snapshotNow:  () => ipcRenderer.invoke('cloudBackup:snapshotNow') as Promise<boolean>,
        // Restore UI.
        list:         () => ipcRenderer.invoke('cloudBackup:list') as Promise<Array<{ id: string; createdAt: string; generation: 'daily' | 'weekly' | 'monthly'; sizeBytes: number; reviewCount: number | null; appVersion: string | null }>>,
        restore:      (snapshotId: string) => ipcRenderer.invoke('cloudBackup:restore', snapshotId) as Promise<{ success: boolean; error?: string; safetyBackup?: string }>,
        restart:      () => ipcRenderer.invoke('cloudBackup:restart'),
    },
    // Row-level cloud sync (SEKEL-157).
    sync: {
        getStatus: () => ipcRenderer.invoke('sync:getStatus'),
        syncNow:   () => ipcRenderer.invoke('sync:syncNow'),
        retryFailed: () => ipcRenderer.invoke('sync:retryFailed'),
        nudge:     () => ipcRenderer.invoke('sync:nudge'),
        onStatus:  (cb: (status: unknown) => void) => {
            const listener = (_event: unknown, status: unknown) => cb(status);
            ipcRenderer.on('sync:status', listener);
            return () => { ipcRenderer.removeListener('sync:status', listener); };
        },
        // Pulled changes from another device were written locally.
        onApplied: (cb: (tables: string[]) => void) => {
            const listener = (_event: unknown, tables: string[]) => cb(tables);
            ipcRenderer.on('sync:applied', listener);
            return () => { ipcRenderer.removeListener('sync:applied', listener); };
        },
    },

    // Personalized FSRS parameters (SEKEL-170).
    fsrs: {
        status:   (userId: string) => ipcRenderer.invoke('fsrs:status', userId),
        optimize: (userId: string) => ipcRenderer.invoke('fsrs:optimize', userId),
        onProgress: (cb: (progress: unknown) => void) => {
            const listener = (_event: unknown, progress: unknown) => cb(progress);
            ipcRenderer.on('fsrs:progress', listener);
            return () => { ipcRenderer.removeListener('fsrs:progress', listener); };
        },
        setActiveWeights: (w: number[] | null) => ipcRenderer.invoke('fsrs:setActiveWeights', w),
    },

    obs: {
        getMetrics: () => ipcRenderer.invoke('obs:getMetrics'),
    },

    exam: {
        listExams:       () => ipcRenderer.invoke('exam:list-exams'),
        getProfile:      (userId: string) => ipcRenderer.invoke('exam:get-profile', userId),
        upsertProfile:   (userId: string, examId: number, examDate: string | null, sessionMode?: string) =>
                             ipcRenderer.invoke('exam:upsert-profile', userId, examId, examDate, sessionMode),
        updateProfile:   (userId: string, updates: { exam_date?: string; session_mode?: string }) =>
                             ipcRenderer.invoke('exam:update-profile', userId, updates),
        deleteProfile:   (userId: string) => ipcRenderer.invoke('exam:delete-profile', userId),
        fetchAllCardIds: (userId: string) => ipcRenderer.invoke('exam:fetch-all-card-ids', userId),
    },

    update: {
        onDownloaded: (cb: (data: { version: string; notes: string | null }) => void) => {
            const listener = (_event: unknown, data: { version: string; notes: string | null }) => cb(data);
            ipcRenderer.on('update:downloaded', listener);
            return () => ipcRenderer.removeListener('update:downloaded', listener);
        },
        install: () => ipcRenderer.invoke('update:install'),
    },

    tour: {
        onReplay: (cb: () => void) => {
            const listener = () => cb();
            ipcRenderer.on('tour:replay', listener);
            return () => ipcRenderer.removeListener('tour:replay', listener);
        },
    },

    // Focus mode (SEKEL-167): full screen + muted SEKEL notifications.
    window: {
        setFocusMode: (active: boolean) => ipcRenderer.invoke('window:setFocusMode', active),
        onFocusModeEnded: (cb: () => void) => {
            const listener = () => cb();
            ipcRenderer.on('window:focusModeEnded', listener);
            return () => ipcRenderer.removeListener('window:focusModeEnded', listener);
        },
    },

    plan: {
        compute:      (userId: string, examKey: string, deckIds?: string[]) =>
                          ipcRenderer.invoke('plan:compute', userId, examKey, deckIds),
        getDeckUnseenCounts: (userId: string) =>
                          ipcRenderer.invoke('plan:getDeckUnseenCounts', userId),
        create:       (userId: string, examKey: string, cardsPerDay: number, name: string, snapshot: unknown) =>
                          ipcRenderer.invoke('plan:create', userId, examKey, cardsPerDay, name, snapshot),
        getActive:    (userId: string, examKey?: string) =>
                          ipcRenderer.invoke('plan:getActive', userId, examKey),
        list:         (userId: string) =>
                          ipcRenderer.invoke('plan:list', userId),
        archive:      (userId: string, planId: string) =>
                          ipcRenderer.invoke('plan:archive', userId, planId),
        delete:       (userId: string, planId: string) =>
                          ipcRenderer.invoke('plan:delete', userId, planId),
        reactivate:   (userId: string, planId: string) =>
                          ipcRenderer.invoke('plan:reactivate', userId, planId),
        rebalance:    (userId: string, examKey: string) =>
                          ipcRenderer.invoke('plan:rebalance', userId, examKey),
        getProgress:  (userId: string, activatedAt: string, deckFilter: string[] | null) =>
                          ipcRenderer.invoke('plan:getProgress', userId, activatedAt, deckFilter),
        setOverride:  (userId: string, newPerDayOverride: number) =>
                          ipcRenderer.invoke('plan:setOverride', userId, newPerDayOverride),
        clearOverride: (userId: string) =>
                          ipcRenderer.invoke('plan:clearOverride', userId),
        updateRate:   (userId: string, examKey: string, newRate: number) =>
                          ipcRenderer.invoke('plan:updateRate', userId, examKey, newRate),
        fetchPlansReferencingDecks: (userId: string, deckIds: string[]) =>
                          ipcRenderer.invoke('plan:fetchPlansReferencingDecks', userId, deckIds),
    },
});
