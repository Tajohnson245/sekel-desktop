/**
 * SEKEL-163: true retention, the backlog-honest due forecast and the
 * desired-retention workload preview — the SQLite side. The math lives in
 * pure lib/ modules (retentionStats, dueForecast, workloadSim).
 */
import { getDb } from './index';
import { summarizeTrueRetention, type RetentionReviewRow, type TrueRetentionSummary } from '../../lib/retentionStats';
import { bucketDueForecast, type ForecastDay } from '../../lib/dueForecast';
import { simulateWorkload, type SimCard, type WorkloadResult } from '../../lib/workloadSim';
import { clampTargetRetention } from '../../lib/fsrs';
import { normalizeWeights } from '../../lib/fsrsPersonalization';
import { localDateKey } from '../../lib/localDate';
import { summarizeCalibration, type CalibrationRow, type CalibrationSummary } from '../../lib/confidence';

/** Review-state reviews from the start of the month `months - 1` months ago. */
export function fetchTrueRetention(userId: string, months = 6): TrueRetentionSummary {
    const now = new Date();
    const m = Math.max(1, Math.min(24, Math.floor(months)));
    // Earlier of: first day of the oldest month shown, and 30 days back.
    const monthStart = new Date(now.getFullYear(), now.getMonth() - (m - 1), 1);
    const day30 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    const since = monthStart < day30 ? monthStart : day30;
    const rows = getDb().prepare(`
        SELECT r.card_id, r.review_time, r.rating, r.state_before
        FROM reviews r
        WHERE r.user_id = ? AND r.review_time >= ? AND r.state_before = 'review'
    `).all(userId, since.toISOString()) as RetentionReviewRow[];
    return summarizeTrueRetention(rows, now, m);
}

/**
 * Confidence calibration (SEKEL-168): reviews from the last `days` days that
 * carry a pre-reveal confidence tag, summarized by lib/confidence.
 */
export function fetchConfidenceCalibration(userId: string, days = 30): CalibrationSummary {
    const d = Math.max(1, Math.min(365, Math.floor(days)));
    const since = new Date(Date.now() - d * 86_400_000).toISOString();
    const rows = getDb().prepare(`
        SELECT r.confidence, r.rating
        FROM reviews r
        WHERE r.user_id = ? AND r.review_time >= ? AND r.confidence IS NOT NULL
    `).all(userId, since) as CalibrationRow[];
    return summarizeCalibration(rows, d);
}

export interface DueForecast {
    days: ForecastDay[];
    /** Studyable cards never seen (not suspended). */
    unseen: number;
}

/**
 * Started cards due in the next `days` local days, overdue ones on today.
 * Suspended cards are excluded; buried ones count on the day they come back.
 */
export function fetchDueForecast(userId: string, days = 30): DueForecast {
    const d = Math.max(1, Math.min(365, Math.floor(days)));
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
    const db = getDb();
    const cards = db.prepare(`
        SELECT c.due, c.buried_until
        FROM cards c
        JOIN notes n ON n.id = c.note_id
        JOIN decks dk ON dk.id = n.deck_id
        WHERE dk.user_id = ? AND c.state != 'new' AND c.suspended = 0
          AND c.due < ?
    `).all(userId, end.toISOString()) as { due: string; buried_until: string | null }[];
    const { n } = db.prepare(`
        SELECT COUNT(*) AS n
        FROM cards c
        JOIN notes nt ON nt.id = c.note_id
        JOIN decks dk ON dk.id = nt.deck_id
        WHERE dk.user_id = ? AND c.state = 'new' AND c.suspended = 0
    `).get(userId) as { n: number };
    return { days: bucketDueForecast(cards, now, d), unseen: n };
}

// ── Workload preview ──────────────────────────────────────────────────────────

const CACHE_TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; result: WorkloadResult }>();
let cardsCache: { key: string; at: number; cards: SimCard[]; newAvailable: number } | null = null;

function loadSimCards(userId: string): { cards: SimCard[]; newAvailable: number } {
    const key = `${userId}|${localDateKey(new Date())}`;
    if (cardsCache && cardsCache.key === key && Date.now() - cardsCache.at < CACHE_TTL_MS) return cardsCache;
    const db = getDb();
    const rows = db.prepare(`
        SELECT c.state, c.due, c.buried_until, c.stability, c.difficulty, c.elapsed_days,
               c.scheduled_days, c.reps, c.lapses, c.last_review, c.learning_steps
        FROM cards c
        JOIN notes n ON n.id = c.note_id
        JOIN decks dk ON dk.id = n.deck_id
        WHERE dk.user_id = ? AND c.state != 'new' AND c.suspended = 0
    `).all(userId) as (SimCard & { buried_until: string | null })[];
    const cards: SimCard[] = rows.map(({ buried_until, ...c }) => ({
        ...c,
        // A buried card comes back when the bury lifts.
        due: buried_until && buried_until > c.due ? buried_until : c.due,
    }));
    const { n } = db.prepare(`
        SELECT COUNT(*) AS n
        FROM cards c
        JOIN notes nt ON nt.id = c.note_id
        JOIN decks dk ON dk.id = nt.deck_id
        WHERE dk.user_id = ? AND c.state = 'new' AND c.suspended = 0
    `).get(userId) as { n: number };
    cardsCache = { key, at: Date.now(), cards, newAvailable: n };
    return cardsCache;
}

/**
 * Average reviews/day over the next `days` days for each candidate retention,
 * simulated with the given FSRS-6 weights (`w`: the user's personalized
 * parameters, SEKEL-170) or the defaults. Results are cached per
 * user/day/retention/pace/weights for five minutes, so moving the slider back
 * and forth doesn't re-simulate.
 */
export function simulateRetentionWorkload(
    userId: string,
    retentions: number[],
    opts: { newPerDay?: number; days?: number; w?: readonly number[] | null } = {},
): WorkloadResult[] {
    const days = Math.max(7, Math.min(90, Math.floor(opts.days ?? 30)));
    const newPerDay = Math.max(0, Math.min(9999, Math.floor(opts.newPerDay ?? 20)));
    const unique = Array.from(new Set(retentions.map(clampTargetRetention))).slice(0, 8);
    const w = normalizeWeights(opts.w);
    const wKey = w ? w.map((x) => x.toFixed(4)).join(',') : 'default';
    const data = loadSimCards(userId);
    const dayKey = localDateKey(new Date());
    const now = Date.now();
    return unique.map((r) => {
        const key = `${userId}|${dayKey}|${r}|${newPerDay}|${days}|${wKey}`;
        const hit = cache.get(key);
        if (hit && now - hit.at < CACHE_TTL_MS) return hit.result;
        const result = simulateWorkload({ cards: data.cards, newAvailable: data.newAvailable, newPerDay, days, w }, r);
        cache.set(key, { at: now, result });
        if (cache.size > 200) cache.delete(cache.keys().next().value as string);
        return result;
    });
}

/** Drops cached simulations (e.g. after reviews change the card set). */
export function clearWorkloadCache(): void {
    cache.clear();
    cardsCache = null;
}
