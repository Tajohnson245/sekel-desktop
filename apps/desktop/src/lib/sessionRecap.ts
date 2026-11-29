/**
 * Session-end recap derivation (SEKEL-161) — what the study player logged this
 * session, turned into the "how did it go / where to next" summary. Pure so it
 * can be unit-tested without a render.
 */
import type { Rating } from './types';

/** One grade given in the session, in order. Undo pops the last entry. */
export interface RatingLogEntry {
    cardId: string;
    deckId: string;
    rating: Rating;
    durationMs: number;
    /** Practice-only grade: no review row was written, the schedule is unchanged. */
    practice: boolean;
    /** The card was new (first time seen) when graded — the session goal's "new" part (SEKEL-167). */
    wasNew?: boolean;
    /** Pre-reveal confidence given before the reveal (SEKEL-168): 1 sure, 0 unsure; absent = not asked. */
    confidence?: 0 | 1;
    /** A practice re-check of a confident miss (SEKEL-168) — not counted as another review. */
    recheck?: boolean;
}

/** A blueprint system's miss count this session (from the session's review rows). */
export interface SystemMisses {
    key: string;
    label: string;
    missCount: number;
}

export interface WeakestArea {
    kind: 'system' | 'deck';
    key: string;
    label: string;
    againCount: number;
}

export interface RecapSummary {
    reviewed: number;
    durationMs: number;
    /** Share of grades that weren't Again (same-session accuracy, SEKEL-159); null when nothing was graded. */
    accuracy: number | null;
    againCount: number;
    /** Distinct cards graded Again, in the order first missed. */
    missedCardIds: string[];
    weakest: WeakestArea | null;
    /** Every grade was practice (nothing touched the schedule). */
    practiceOnly: boolean;
    /** Real reviews marked Sure and graded Again (SEKEL-168). */
    confidentMisses: number;
    /** Re-checks of confident misses done this session. */
    rechecked: number;
    /** Re-checks not graded Again. */
    recheckedRight: number;
}

/**
 * @param deckNames deckId → name, for the deck fallback of "weakest area".
 * @param systemMisses this session's misses by blueprint system, when the
 *   cards are classified. Preferred over decks: a system ("Cardiovascular")
 *   says more about what to study than a deck name does.
 */
export function deriveRecap(
    log: RatingLogEntry[],
    deckNames: ReadonlyMap<string, string>,
    systemMisses: SystemMisses[] = [],
): RecapSummary {
    let durationMs = 0;
    let againCount = 0;
    const missed: string[] = [];
    const missedSet = new Set<string>();
    const deckAgains = new Map<string, number>();
    let confidentMisses = 0;
    let rechecked = 0;
    let recheckedRight = 0;
    let reviewed = 0;

    for (const e of log) {
        durationMs += e.durationMs;
        // A re-check is a second look at a card already counted (SEKEL-168).
        if (e.recheck) {
            rechecked += 1;
            if (e.rating !== 'again') recheckedRight += 1;
            continue;
        }
        reviewed += 1;
        if (!e.practice && e.confidence === 1 && e.rating === 'again') confidentMisses += 1;
        if (e.rating !== 'again') continue;
        againCount += 1;
        deckAgains.set(e.deckId, (deckAgains.get(e.deckId) ?? 0) + 1);
        if (!missedSet.has(e.cardId)) {
            missedSet.add(e.cardId);
            missed.push(e.cardId);
        }
    }

    let weakest: WeakestArea | null = null;
    if (againCount > 0) {
        const topSystem = systemMisses
            .filter((s) => s.missCount > 0)
            .reduce<SystemMisses | null>((best, s) => (!best || s.missCount > best.missCount ? s : best), null);
        if (topSystem) {
            weakest = { kind: 'system', key: topSystem.key, label: topSystem.label, againCount: topSystem.missCount };
        } else {
            let bestDeck: string | null = null;
            let bestCount = 0;
            for (const [deckId, count] of deckAgains) {
                if (count > bestCount && deckNames.has(deckId)) {
                    bestDeck = deckId;
                    bestCount = count;
                }
            }
            if (bestDeck) {
                weakest = { kind: 'deck', key: bestDeck, label: deckNames.get(bestDeck)!, againCount: bestCount };
            }
        }
    }

    return {
        reviewed,
        durationMs,
        accuracy: reviewed > 0 ? Math.round(((reviewed - againCount) / reviewed) * 100) : null,
        againCount,
        missedCardIds: missed,
        weakest,
        practiceOnly: reviewed > 0 && log.every((e) => e.practice),
        confidentMisses,
        rechecked,
        recheckedRight,
    };
}

/** "4 min" / "45 s" style duration parts for the recap's time stat. */
export function splitDuration(ms: number): { value: number; unit: 'sec' | 'min' } {
    const seconds = Math.max(0, Math.round(ms / 1000));
    if (seconds < 60) return { value: seconds, unit: 'sec' };
    return { value: Math.round(seconds / 60), unit: 'min' };
}

/** Local midnight at the start of tomorrow and the day after, as ISO strings. */
export function tomorrowWindow(now: Date = new Date()): { from: string; to: string } {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2);
    return { from: start.toISOString(), to: end.toISOString() };
}

// ── Reflection notes ────────────────────────────────────────────────────────
// The optional "what will you do differently?" line is kept on this device only
// (localStorage). It is free text the user wrote for themselves: it isn't worth
// a synced column (deck_sessions is mirrored to Supabase, so a new column means
// a cloud migration), and it doesn't belong in user_profiles.ui_state, which
// syncs display prefs.

const REFLECTIONS_KEY = 'sekel-session-reflections';

// Direct localStorage access (not lib/uiState, which pulls in the Supabase
// client) so this module stays pure and testable.
function readLocal(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
}

function writeLocal(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
const MAX_REFLECTIONS = 30;

export interface SessionReflection {
    sessionId: string | null;
    at: string;
    text: string;
}

export function readReflections(): SessionReflection[] {
    try {
        const raw = readLocal(REFLECTIONS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((r): r is SessionReflection =>
            !!r && typeof r === 'object' && typeof (r as SessionReflection).text === 'string'
            && typeof (r as SessionReflection).at === 'string');
    } catch {
        return [];
    }
}

/** Most recent reflection, if any — shown at the next recap as "Last time". */
export function latestReflection(): SessionReflection | null {
    const all = readReflections();
    return all.length > 0 ? all[all.length - 1] : null;
}

export function saveReflection(text: string, sessionId: string | null, now: Date = new Date()): SessionReflection | null {
    const trimmed = text.trim().slice(0, 500);
    if (!trimmed) return null;
    const entry: SessionReflection = { sessionId, at: now.toISOString(), text: trimmed };
    const next = [...readReflections(), entry].slice(-MAX_REFLECTIONS);
    writeLocal(REFLECTIONS_KEY, JSON.stringify(next));
    return entry;
}
