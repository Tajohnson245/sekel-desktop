/**
 * Card triage in SQLite (SEKEL-162): the "is this card studyable now"
 * predicate every queue / count query shares, and the writes behind suspend,
 * bury, flag and leech. None of these write review rows — triage is not a
 * grade, so it never touches retention, streaks or plan progress.
 */
import { getDb } from './index';
import type { CardTriagePatch } from '../../lib/cardTriage';

/**
 * SQL predicate: the card is neither suspended nor buried right now. Bury
 * instants are UTC ISO strings, compared with SQLite's own clock in the same
 * format, so the predicate needs no bound parameter and drops into any query.
 */
export function availableCardSql(alias = 'c'): string {
    const p = alias ? `${alias}.` : '';
    return `(${p}suspended = 0 AND (${p}buried_until IS NULL OR ${p}buried_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`;
}

/** availableCardSql('c') — the alias every card query in service.ts uses. */
export const CARD_AVAILABLE = availableCardSql('c');

const MAX_IDS = 5000;

/**
 * Applies a triage patch to the user's own cards. Foreign / unknown ids are
 * ignored. updated_at is bumped so the change syncs (last writer wins).
 * Returns the number of cards changed.
 */
export function updateCardTriage(userId: string, cardIds: string[], patch: CardTriagePatch): number {
    const ids = Array.from(new Set(cardIds.filter((id) => typeof id === 'string' && id.length > 0))).slice(0, MAX_IDS);
    if (!userId || ids.length === 0) return 0;
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const key of ['suspended', 'buried_until', 'flag', 'is_leech'] as const) {
        if (key in patch) {
            sets.push(`${key} = ?`);
            values.push(patch[key] ?? null);
        }
    }
    if (sets.length === 0) return 0;
    sets.push('updated_at = ?');
    values.push(new Date().toISOString());
    const db = getDb();
    let changed = 0;
    db.transaction(() => {
        // Chunked: SQLite caps bound parameters per statement.
        for (let i = 0; i < ids.length; i += 500) {
            const chunk = ids.slice(i, i + 500);
            const ph = chunk.map(() => '?').join(',');
            changed += db.prepare(`UPDATE cards SET ${sets.join(', ')} WHERE user_id = ? AND id IN (${ph})`)
                .run(...values, userId, ...chunk).changes;
        }
    })();
    return changed;
}

/** "Unsuspend all" for a deck: clears suspension on every suspended card in it. Returns the count. */
export function unsuspendDeck(userId: string, deckId: string): number {
    if (!userId || !deckId) return 0;
    return getDb().prepare(`
        UPDATE cards SET suspended = 0, updated_at = ?
         WHERE user_id = ? AND suspended = 1
           AND note_id IN (SELECT id FROM notes WHERE deck_id = ?)
    `).run(new Date().toISOString(), userId, deckId).changes;
}
