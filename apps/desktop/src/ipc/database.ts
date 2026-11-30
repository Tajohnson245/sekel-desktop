import { app } from 'electron';
import { instrumentedHandle } from '@sekel/observability';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as dbService from '../main/db/service';
import type { DateRangeDays } from '@sekel/db';
import type { PlanNewScope } from '../lib/types';
import * as timeTravel from '../main/db/timeTravel';
import { getDb } from '../main/db/index';
import { readDeletedItems } from '../main/backup/deletionLog';
import { exportDeckAsApkg, getExportableCardCount } from '../main/export/index';
import { exportAsSekel } from '../main/export/sekel';
import { getSekelImportSummary, importSekelFile } from '../main/import/sekel';
import { updateCardTriage, unsuspendDeck } from '../main/db/cardTriage';
import { fetchTrueRetention, fetchDueForecast, simulateRetentionWorkload, clearWorkloadCache, fetchConfidenceCalibration } from '../main/db/retentionService';
import { normalizeWeights } from '../lib/fsrsPersonalization';
import { sanitizeTriagePatch } from '../lib/cardTriage';
import { searchNotes } from '../main/db/noteSearch';
import { saveDrafts, deleteDrafts, acceptDrafts, fetchNoteSource } from '../main/db/draftService';
import { insertSampleDeck } from '../main/db/sampleDeckService';
import {
    validate,
    createDeckRules,
    createNoteRules,
    updateCardAfterReviewRules,
    insertReviewRules,
    createDeckFromMissedCardsRules,
    sanitizeDraftInserts,
    assertIdList,
} from './validation';

/** Accepts only a well-formed { deckIds: string[] | null } from the renderer. */
function sanitizePlanScope(scope: unknown): PlanNewScope | undefined {
    if (!scope || typeof scope !== 'object') return undefined;
    const { deckIds } = scope as { deckIds?: unknown };
    if (deckIds === null) return { deckIds: null };
    if (Array.isArray(deckIds) && deckIds.every((id) => typeof id === 'string')) return { deckIds: deckIds as string[] };
    return undefined;
}

export function setupDatabaseHandlers(): void {
    // ── Decks ──────────────────────────────────────────────────────────────────
    instrumentedHandle('db:fetchDecks', (_e, userId: string) =>
        dbService.fetchDecks(userId));

    instrumentedHandle('db:fetchDeck', (_e, id: string) =>
        dbService.fetchDeck(id));

    instrumentedHandle('db:createDeck', (_e, deck) => {
        validate('db:createDeck', deck, createDeckRules);
        return dbService.createDeck(deck);
    });

    instrumentedHandle('db:updateDeck', (_e, id: string, updates) =>
        dbService.updateDeck(id, updates));

    instrumentedHandle('db:deleteDeck', (_e, id: string) =>
        dbService.deleteDeck(id));

    instrumentedHandle('db:deleteDecks', (_e, ids: string[]) =>
        dbService.deleteDecks(ids));

    instrumentedHandle('db:fetchFsrsGradingNotice', (_e, userId: string) =>
        dbService.fetchFsrsGradingNotice(userId));

    instrumentedHandle('db:clearFsrsGradingNotice', (_e, userId: string) =>
        dbService.clearFsrsGradingNotice(userId));

    instrumentedHandle('db:fetchDeckStats', (_e, deckId: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number, planScope?: PlanNewScope) =>
        dbService.fetchDeckStats(deckId, userId, dailyNewLimit, dailyReviewLimit, sanitizePlanScope(planScope)));

    instrumentedHandle('db:fetchAllDueCardsCount', (_e, userId: string, dailyNewLimit?: number, dailyReviewLimit?: number) =>
        dbService.fetchAllDueCardsCount(userId, dailyNewLimit, dailyReviewLimit));

    instrumentedHandle('db:fetchGlobalRetention', (_e, userId: string, days?: number) =>
        dbService.fetchGlobalRetention(userId, days));

    instrumentedHandle('db:fetchDeckRetentionBatch', (_e, deckIds: string[], userId: string, days?: number) =>
        dbService.fetchDeckRetentionBatch(deckIds, userId, days));

    // ── Statistics ───────────────────────────────────────────────────────────────
    instrumentedHandle('db:fetchTodaySummary', (_e, userId: string) =>
        dbService.fetchTodaySummary(userId));

    instrumentedHandle('db:fetchCardCountsByMaturity', (_e, userId: string, deckId?: string) =>
        dbService.fetchCardCountsByMaturity(userId, deckId));

    instrumentedHandle('db:fetchRetentionByMaturity', (_e, userId: string, days?: number) =>
        dbService.fetchRetentionByMaturity(userId, days));

    // SEKEL-163: true retention vs target, due forecast, workload preview.
    instrumentedHandle('db:fetchTrueRetention', (_e, userId: string, months?: number) =>
        fetchTrueRetention(userId, typeof months === 'number' ? months : 6));

    // SEKEL-168: confidence calibration (Sure vs Unsure accuracy).
    instrumentedHandle('db:fetchConfidenceCalibration', (_e, userId: string, days?: number) =>
        fetchConfidenceCalibration(userId, typeof days === 'number' && Number.isFinite(days) ? days : 30));

    instrumentedHandle('db:fetchDueForecast', (_e, userId: string, days?: number) =>
        fetchDueForecast(userId, typeof days === 'number' ? days : 30));

    instrumentedHandle('db:simulateRetentionWorkload', (_e, userId: string, retentions: unknown, opts?: { newPerDay?: unknown; days?: unknown; w?: unknown }) => {
        const list = Array.isArray(retentions) ? retentions.filter((r): r is number => typeof r === 'number') : [];
        return simulateRetentionWorkload(userId, list, {
            newPerDay: typeof opts?.newPerDay === 'number' ? opts.newPerDay : undefined,
            days: typeof opts?.days === 'number' ? opts.days : undefined,
            // Personalized FSRS weights (SEKEL-170); anything malformed → defaults.
            w: normalizeWeights(opts?.w),
        });
    });

    instrumentedHandle('db:fetchSessionClassificationBreakdown', (_e, sessionId: string) =>
        dbService.fetchSessionClassificationBreakdown(sessionId));

    instrumentedHandle('db:fetchMissedCardStats', (_e, userId: string, examKey: string, days: number | null) =>
        dbService.fetchMissedCardStats(userId, examKey, days as DateRangeDays));

    instrumentedHandle('db:fetchMissRateTrend', (_e, userId: string, days: number | null) =>
        dbService.fetchMissRateTrend(userId, days as DateRangeDays));

    // ── Cards ──────────────────────────────────────────────────────────────────
    instrumentedHandle('db:fetchDueCards', (_e, deckId: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number, examKey?: string, planScope?: PlanNewScope) =>
        dbService.fetchDueCards(deckId, userId, dailyNewLimit, dailyReviewLimit, examKey || undefined, sanitizePlanScope(planScope)));

    instrumentedHandle('db:fetchDueCardsFocused', (_e, deckId: string, systemKeys: string[], examKey: string, userId?: string, dailyNewLimit?: number, dailyReviewLimit?: number) =>
        dbService.fetchDueCardsFocused(deckId, systemKeys, examKey, userId, dailyNewLimit, dailyReviewLimit));

    instrumentedHandle('db:fetchDueCardsCrossDeck', (_e, userId: string, deckIds: string[] | null, dailyNewLimit?: number, dailyReviewLimit?: number, examKey?: string, globalNewLimit?: number) =>
        dbService.fetchDueCardsCrossDeck(userId, deckIds, dailyNewLimit, dailyReviewLimit, examKey, globalNewLimit));

    instrumentedHandle('db:fetchDueCardsFocusedCrossDeck', (_e, userId: string, deckIds: string[] | null, systemKeys: string[], examKey: string, dailyNewLimit?: number, dailyReviewLimit?: number) =>
        dbService.fetchDueCardsFocusedCrossDeck(userId, deckIds, systemKeys, examKey, dailyNewLimit, dailyReviewLimit));

    instrumentedHandle('db:fetchCardsByIds', (_e, userId: string, cardIds: unknown) =>
        dbService.fetchCardsByIds(userId, Array.isArray(cardIds) ? cardIds.filter((id): id is string => typeof id === 'string') : []));

    instrumentedHandle('db:countDueInWindow', (_e, userId: string, deckIds: unknown, fromISO: string, toISO: string) =>
        dbService.countDueInWindow(
            userId,
            Array.isArray(deckIds) ? deckIds.filter((id): id is string => typeof id === 'string') : null,
            String(fromISO),
            String(toISO),
        ));

    // Card triage (SEKEL-162): suspend / bury / flag / leech. Never a review row.
    instrumentedHandle('db:updateCardTriage', (_e, userId: unknown, cardIds: unknown, patch: unknown) => {
        if (typeof userId !== 'string' || !userId) {
            throw new Error('IPC validation failed (db:updateCardTriage): userId must be a non-empty string');
        }
        if (!Array.isArray(cardIds)) {
            throw new Error('IPC validation failed (db:updateCardTriage): cardIds must be an array');
        }
        let clean;
        try {
            clean = sanitizeTriagePatch(patch);
        } catch (err) {
            throw new Error(`IPC validation failed (db:updateCardTriage): ${(err as Error).message}`);
        }
        return updateCardTriage(userId, cardIds.filter((id): id is string => typeof id === 'string'), clean);
    });

    instrumentedHandle('db:unsuspendDeck', (_e, userId: unknown, deckId: unknown) => {
        if (typeof userId !== 'string' || !userId || typeof deckId !== 'string' || !deckId) {
            throw new Error('IPC validation failed (db:unsuspendDeck): userId and deckId must be non-empty strings');
        }
        return unsuspendDeck(userId, deckId);
    });

    instrumentedHandle('db:fetchAllCardsForStudy', (_e, deckId: string, limit?: number) =>
        dbService.fetchAllCardsForStudy(deckId, limit));

    instrumentedHandle('db:fetchAllCardsForDeck', (_e, deckId: string) =>
        dbService.fetchAllCardsForDeck(deckId));

    instrumentedHandle('db:updateCardAfterReview', (_e, cardId: string, updates) => {
        if (typeof cardId !== 'string' || cardId.length === 0) {
            throw new Error('IPC validation failed (db:updateCardAfterReview): cardId must be a non-empty string');
        }
        validate('db:updateCardAfterReview', updates, updateCardAfterReviewRules);
        return dbService.updateCardAfterReview(cardId, updates);
    });

    instrumentedHandle('db:createCard', (_e, card) =>
        dbService.createCard(card));

    instrumentedHandle('db:fetchCardsByNote', (_e, noteId: string) =>
        dbService.fetchCardsByNote(noteId));

    // ── Notes ──────────────────────────────────────────────────────────────────
    instrumentedHandle('db:fetchNotesByDeck', (_e, deckId: string) =>
        dbService.fetchNotesByDeck(deckId));

    // Command palette card-text search (SEKEL-164): capped LIKE over note fields.
    instrumentedHandle('db:searchNotes', (_e, userId: unknown, query: unknown, limit: unknown) =>
        typeof userId === 'string' && typeof query === 'string'
            ? searchNotes(userId, query.slice(0, 200), typeof limit === 'number' ? limit : undefined)
            : []);

    instrumentedHandle('db:createNote', (_e, note) => {
        validate('db:createNote', note, createNoteRules);
        return dbService.createNote(note);
    });

    instrumentedHandle('db:updateNote', (_e, id: string, updates) =>
        dbService.updateNote(id, updates));

    instrumentedHandle('db:deleteNote', (_e, id: string) =>
        dbService.deleteNote(id));

    instrumentedHandle('db:deleteAllCardsInDeck', (_e, deckId: string) =>
        dbService.deleteAllCardsInDeck(deckId));

    instrumentedHandle('db:createNoteWithCards', (_e, note, templateCount?: number) =>
        dbService.createNoteWithCards(note, templateCount));

    // ── Note Types ─────────────────────────────────────────────────────────────
    instrumentedHandle('db:fetchNoteTypes', (_e, userId: string) =>
        dbService.fetchNoteTypes(userId));

    instrumentedHandle('db:createNoteType', (_e, noteType) =>
        dbService.createNoteType(noteType));

    // ── Reviews ────────────────────────────────────────────────────────────────
    instrumentedHandle('db:insertReview', (_e, params) => {
        validate('db:insertReview', params, insertReviewRules);
        return dbService.insertReview(params);
    });

    instrumentedHandle('db:deleteReview', (_e, reviewId: string, userId: string) => {
        if (typeof reviewId !== 'string' || !reviewId || typeof userId !== 'string' || !userId) {
            throw new Error('IPC validation failed (db:deleteReview): reviewId and userId must be non-empty strings');
        }
        return dbService.deleteReview(reviewId, userId);
    });

    // A rating, atomically: the card's new schedule + its review row.
    instrumentedHandle('db:recordReview', (_e, cardId: string, updates, review) => {
        if (typeof cardId !== 'string' || cardId.length === 0) {
            throw new Error('IPC validation failed (db:recordReview): cardId must be a non-empty string');
        }
        validate('db:recordReview', updates, updateCardAfterReviewRules);
        validate('db:recordReview', review, insertReviewRules);
        if ((review as { card_id?: unknown }).card_id !== cardId) {
            throw new Error('IPC validation failed (db:recordReview): review.card_id must match cardId');
        }
        clearWorkloadCache();
        return dbService.recordReview(cardId, updates, review);
    });

    // Undo of a rating, atomically: restore the card + delete its review row.
    instrumentedHandle('db:undoReview', (_e, cardId: string, revert, reviewId: string | null, userId: string) => {
        if (typeof cardId !== 'string' || !cardId || typeof userId !== 'string' || !userId) {
            throw new Error('IPC validation failed (db:undoReview): cardId and userId must be non-empty strings');
        }
        if (reviewId !== null && (typeof reviewId !== 'string' || !reviewId)) {
            throw new Error('IPC validation failed (db:undoReview): reviewId must be a non-empty string or null');
        }
        validate('db:undoReview', revert, updateCardAfterReviewRules);
        return dbService.undoReview(cardId, revert, reviewId, userId);
    });

    instrumentedHandle('db:fetchUserReviewHistory', (_e, userId: string, days?: number) =>
        dbService.fetchUserReviewHistory(userId, days));

    // ── Deck Sessions ──────────────────────────────────────────────────────────
    instrumentedHandle('db:createDeckSession', (_e, userId: string, deckId: string) =>
        dbService.createDeckSession(userId, deckId));

    instrumentedHandle('db:createStudySession', (_e, userId: string, kind: 'deck' | 'review_all' | 'focused', representativeDeckId: string, scope: 'all' | 'plan' | null, systemKeys: string[] | null) =>
        dbService.createStudySession(userId, kind, representativeDeckId, scope, systemKeys));

    instrumentedHandle('db:completeDeckSession', (_e, sessionId: string) =>
        dbService.completeDeckSession(sessionId));

    instrumentedHandle('db:abandonOpenSessions', (_e, userId: string) =>
        dbService.abandonOpenSessions(userId));

    instrumentedHandle('db:fetchBulkClassifiedCardCount', (_e, deckIds: string[]) =>
        dbService.fetchBulkClassifiedCardCount(deckIds));

    instrumentedHandle('db:fetchSessionAnalytics', (_e, sessionId: string) =>
        dbService.fetchSessionAnalytics(sessionId));

    instrumentedHandle('db:createDeckFromMissedCards', (_e, params) => {
        validate('db:createDeckFromMissedCards', params, createDeckFromMissedCardsRules);
        const { userId, deckName, cardIds } = params as { userId: string; deckName: string; cardIds: string[] };
        return dbService.createDeckFromMissedCards(userId, deckName, cardIds);
    });

    // ── Drafts ─────────────────────────────────────────────────────────────────
    instrumentedHandle('db:fetchDrafts', (_e, userId: string) =>
        dbService.fetchDrafts(userId));

    instrumentedHandle('db:saveDraft', (_e, userId: string, draft) =>
        dbService.saveDraft(userId, sanitizeDraftInserts('db:saveDraft', [draft])[0]));

    // Curated drafts review (SEKEL-165): batch save / reject / accept.
    instrumentedHandle('db:saveDrafts', (_e, userId: unknown, drafts: unknown) => {
        if (typeof userId !== 'string' || !userId) throw new Error('IPC validation failed (db:saveDrafts): userId must be a non-empty string');
        return saveDrafts(userId, sanitizeDraftInserts('db:saveDrafts', drafts));
    });

    instrumentedHandle('db:deleteDrafts', (_e, userId: unknown, ids: unknown) => {
        if (typeof userId !== 'string' || !userId) throw new Error('IPC validation failed (db:deleteDrafts): userId must be a non-empty string');
        return deleteDrafts(userId, assertIdList('db:deleteDrafts', ids));
    });

    instrumentedHandle('db:acceptDrafts', (_e, userId: unknown, ids: unknown, deckId: unknown) => {
        if (typeof userId !== 'string' || !userId) throw new Error('IPC validation failed (db:acceptDrafts): userId must be a non-empty string');
        if (typeof deckId !== 'string' || !deckId) throw new Error('IPC validation failed (db:acceptDrafts): deckId must be a non-empty string');
        return acceptDrafts(userId, assertIdList('db:acceptDrafts', ids), deckId);
    });

    // Bundled sample deck (SEKEL-166): the renderer names it, main owns the content.
    instrumentedHandle('db:createSampleDeck', (_e, userId: unknown, sampleId: unknown, language: unknown) => {
        if (typeof userId !== 'string' || !userId) throw new Error('IPC validation failed (db:createSampleDeck): userId must be a non-empty string');
        if (typeof sampleId !== 'string' || !sampleId) throw new Error('IPC validation failed (db:createSampleDeck): sampleId must be a non-empty string');
        return insertSampleDeck(userId, sampleId, typeof language === 'string' ? language : null);
    });

    instrumentedHandle('db:fetchNoteSource', (_e, noteId: unknown) => {
        if (typeof noteId !== 'string' || !noteId) return null;
        return fetchNoteSource(noteId);
    });

    instrumentedHandle('db:updateDraft', (_e, id: string, updates) =>
        dbService.updateDraft(id, updates));

    instrumentedHandle('db:deleteDraft', (_e, id: string) =>
        dbService.deleteDraft(id));

    instrumentedHandle('db:clearDrafts', (_e, userId: string) =>
        dbService.clearDrafts(userId));

    // ── Export ─────────────────────────────────────────────────────────────────
    instrumentedHandle('db:exportDeck', (_e, deckId: string, userId: string) =>
        exportDeckAsApkg(deckId, userId));

    instrumentedHandle('db:getExportableCardCount', (_e, deckId: string) =>
        getExportableCardCount(deckId));

    instrumentedHandle('db:exportSekel', (_e, userId: string, deckId: string | null, includeMedia: boolean) =>
        exportAsSekel(userId, deckId, includeMedia));

    instrumentedHandle('db:getSekelImportSummary', (_e, filePath: string) =>
        getSekelImportSummary(filePath));

    instrumentedHandle('db:importSekel', (_e, filePath: string, userId: string) =>
        importSekelFile(filePath, userId));

    // ── Media ──────────────────────────────────────────────────────────────────
    instrumentedHandle('db:saveMediaFile', async (_e, params: {
        buffer: ArrayBuffer;
        filename: string;
        userId: string;
        mimeType: string;
    }) => {
        const { buffer, filename, userId, mimeType } = params;
        const buf = Buffer.from(buffer);
        const sha1 = createHash('sha1').update(buf).digest('hex');

        const existing = dbService.fetchMediaByHash(userId, sha1);
        if (existing) {
            return `sekel-media://${encodeURIComponent(userId)}/${encodeURIComponent(existing.filename)}`;
        }

        const mediaDir = path.join(app.getPath('userData'), 'media');
        await mkdir(mediaDir, { recursive: true });

        const ext = path.extname(filename);
        const destPath = path.join(mediaDir, sha1 + ext);
        await writeFile(destPath, buf);

        dbService.createMedia({
            user_id: userId,
            filename,
            file_path: destPath,
            file_hash: sha1,
            file_size: buf.length,
            mime_type: mimeType,
        });

        return `sekel-media://${encodeURIComponent(userId)}/${encodeURIComponent(filename)}`;
    });

    // ── Time Travel ─────────────────────────────────────────────────────────
    instrumentedHandle('db:timeTravelPreview', (_e, userId: string, daysBack: number) => {
        if (typeof userId !== 'string' || !userId) throw new Error('IPC validation failed (db:timeTravelPreview): userId must be a non-empty string');
        return timeTravel.timeTravelPreview(userId, daysBack);
    });

    instrumentedHandle('db:timeTravelExecute', (_e, userId: string, daysBack: number) => {
        if (typeof userId !== 'string' || !userId) throw new Error('IPC validation failed (db:timeTravelExecute): userId must be a non-empty string');
        return timeTravel.timeTravelExecute(userId, daysBack);
    });

    // ── Deletion Log ──────────────────────────────────────────────────────
    instrumentedHandle('db:getDeletedItems', () =>
        readDeletedItems());

    // ── Intelligence ─────────────────────────────────────────────────────
    instrumentedHandle('db:get-intelligence-summary', (_e, userId: string) =>
        dbService.getIntelligenceSummary(userId));

    // ── Integrity ────────────────────────────────────────────────────────
    instrumentedHandle('db:checkIntegrity', () => {
        const db = getDb();
        const result = db.pragma('integrity_check') as { integrity_check: string }[];
        const fkResult = db.pragma('foreign_key_check') as unknown[];
        if (fkResult.length > 0) {
            return `Foreign key violations: ${fkResult.length}`;
        }
        return result[0]?.integrity_check ?? 'unknown';
    });
}
