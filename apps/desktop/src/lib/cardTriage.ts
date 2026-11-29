/**
 * Card triage (SEKEL-162) — suspend, bury, flag and leech rules shared by the
 * main process (queries, imports) and the renderer (study session actions).
 * Pure and dependency-free, like lib/localDate.
 *
 * Why: a bad card that keeps coming back costs review time and teaches the
 * wrong thing. Anki-style review-screen actions let a learner set it aside or
 * fix it the moment it shows up, and a card that lapses again and again (a
 * "leech", in Wozniak's terms an interference problem) is surfaced so it gets
 * rewritten, split or suspended instead of drilled forever.
 */

/** Lapses at which a card becomes a leech (Anki's default threshold is 8; 6 surfaces them sooner). */
export const LEECH_LAPSE_THRESHOLD = 6;

/** Flags the study shortcut cycles through: none → red → orange → green → blue → none. */
export const CYCLED_FLAG_COUNT = 4;

/** Anki flag numbers 1–7. Imported cards can carry any of them; F cycles the first four. */
export const FLAG_KEYS = ['red', 'orange', 'green', 'blue', 'pink', 'turquoise', 'purple'] as const;
export type FlagKey = typeof FLAG_KEYS[number];

/** Display colour per flag (index = flag number − 1). */
export const FLAG_COLORS: Record<FlagKey, string> = {
    red: '#e5484d',
    orange: '#f76b15',
    green: '#30a46c',
    blue: '#3e63dd',
    pink: '#d6409f',
    turquoise: '#12a594',
    purple: '#8e4ec6',
};

/** The flag after `flag` in the F-key cycle (0 = no flag). A flag outside the cycle clears. */
export function nextFlag(flag: number | null | undefined): number {
    const f = Number(flag) || 0;
    if (f < 0 || f >= CYCLED_FLAG_COUNT) return 0;
    return f + 1;
}

/** 'red' … 'purple' for flags 1–7, null for no / unknown flag. */
export function flagKey(flag: number | null | undefined): FlagKey | null {
    const f = Number(flag) || 0;
    return f >= 1 && f <= FLAG_KEYS.length ? FLAG_KEYS[f - 1] : null;
}

/** Clamps any stored / imported value to a valid flag number (0–7). */
export function normalizeFlag(flag: unknown): number {
    const f = Math.trunc(Number(flag));
    return Number.isFinite(f) && f >= 0 && f <= FLAG_KEYS.length ? f : 0;
}

/**
 * When a card buried now comes back: the start of the next LOCAL calendar day,
 * as a UTC ISO instant (what the queries compare against the current time).
 */
export function nextLocalDayStartISO(now: Date = new Date()): string {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    return d.toISOString();
}

export interface TriageState {
    suspended?: number | null;
    buried_until?: string | null;
    flag?: number | null;
    is_leech?: number | null;
}

/** True when the card is buried at `now` (its bury instant hasn't passed). */
export function isBuried(card: TriageState, now: Date = new Date()): boolean {
    return !!card.buried_until && Date.parse(card.buried_until) > now.getTime();
}

/** True when the card may appear in a study queue at `now`. */
export function isAvailable(card: TriageState, now: Date = new Date()): boolean {
    return !card.suspended && !isBuried(card, now);
}

/**
 * Whether a grade that leaves the card with `lapsesAfter` lapses makes it a
 * leech now: it reached the threshold and wasn't one already.
 */
export function becomesLeech(card: { lapses: number; is_leech?: number | null }, lapsesAfter: number | undefined): boolean {
    if (card.is_leech || lapsesAfter == null) return false;
    return lapsesAfter >= LEECH_LAPSE_THRESHOLD && lapsesAfter > card.lapses;
}

/** The triage columns a patch may set (every field optional). */
export interface CardTriagePatch {
    suspended?: 0 | 1;
    buried_until?: string | null;
    flag?: number;
    is_leech?: 0 | 1;
}

/** The fields of `card` a patch touches — what an Undo writes back. */
export function triageRevert(card: TriageState, patch: CardTriagePatch): CardTriagePatch {
    const out: CardTriagePatch = {};
    if ('suspended' in patch) out.suspended = card.suspended ? 1 : 0;
    if ('buried_until' in patch) out.buried_until = card.buried_until ?? null;
    if ('flag' in patch) out.flag = normalizeFlag(card.flag);
    if ('is_leech' in patch) out.is_leech = card.is_leech ? 1 : 0;
    return out;
}

/** Validates a patch arriving over IPC; throws on anything malformed. */
export function sanitizeTriagePatch(raw: unknown): CardTriagePatch {
    if (!raw || typeof raw !== 'object') throw new Error('triage patch must be an object');
    const p = raw as Record<string, unknown>;
    const out: CardTriagePatch = {};
    const bit = (k: 'suspended' | 'is_leech') => {
        if (!(k in p)) return;
        if (p[k] !== 0 && p[k] !== 1) throw new Error(`triage patch: ${k} must be 0 or 1`);
        out[k] = p[k] as 0 | 1;
    };
    bit('suspended');
    bit('is_leech');
    if ('buried_until' in p) {
        const v = p.buried_until;
        if (v !== null && (typeof v !== 'string' || Number.isNaN(Date.parse(v)))) {
            throw new Error('triage patch: buried_until must be an ISO date string or null');
        }
        out.buried_until = v === null ? null : new Date(v as string).toISOString();
    }
    if ('flag' in p) {
        const f = p.flag;
        if (typeof f !== 'number' || !Number.isInteger(f) || f < 0 || f > FLAG_KEYS.length) {
            throw new Error('triage patch: flag must be an integer 0–7');
        }
        out.flag = f;
    }
    if (Object.keys(out).length === 0) throw new Error('triage patch is empty');
    return out;
}

// ── In-session queue edits ──────────────────────────────────────────────────

/** Removes the card at `index` (suspend / bury mid-session); the next card slides into its slot. */
export function removeFromQueue<T>(queue: readonly T[], index: number): T[] {
    if (index < 0 || index >= queue.length) return [...queue];
    return [...queue.slice(0, index), ...queue.slice(index + 1)];
}

/** Puts a removed card back at `index` (Undo), clamped to the queue's end. */
export function restoreToQueue<T>(queue: readonly T[], index: number, card: T): T[] {
    const at = Math.max(0, Math.min(index, queue.length));
    return [...queue.slice(0, at), card, ...queue.slice(at)];
}

/** Applies `patch` to every queued card with id `cardId` (e.g. a flag change). */
export function patchQueueCard<T extends { id: string }>(queue: readonly T[], cardId: string, patch: Partial<T>): T[] {
    return queue.map((c) => (c.id === cardId ? { ...c, ...patch } : c));
}

// ── Deck detail filters ─────────────────────────────────────────────────────

export type TriageFilter = 'all' | 'suspended' | 'buried' | 'leech' | 'flagged';
export const TRIAGE_FILTERS: TriageFilter[] = ['all', 'suspended', 'buried', 'leech', 'flagged'];

/** Whether a card belongs in the deck-detail list under `filter`. */
export function matchesTriageFilter(card: TriageState, filter: TriageFilter, now: Date = new Date()): boolean {
    switch (filter) {
        case 'suspended': return !!card.suspended;
        case 'buried': return !card.suspended && isBuried(card, now);
        case 'leech': return !!card.is_leech;
        case 'flagged': return normalizeFlag(card.flag) > 0;
        default: return true;
    }
}
