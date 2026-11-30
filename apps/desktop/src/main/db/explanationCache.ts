/**
 * Local cache of "Why?" explanations (SEKEL-171). One row per note, locale and
 * explained text; never synced (regenerable). See the note_explanations
 * migration.
 */

import { createHash } from 'node:crypto';
import { getDb } from './index';
import type { ExplainResult } from '../../../supabase/functions/_shared/explainCard';

/** Hash of exactly what was sent to the AI, so an edited card misses the cache. */
export function explanationHash(parts: { question: string; answer: string; excerpt: string | null }): string {
    return createHash('sha256')
        .update(JSON.stringify([parts.question.trim(), parts.answer.trim(), (parts.excerpt ?? '').trim()]))
        .digest('hex')
        .slice(0, 32);
}

interface Row {
    hint: string;
    explanation: string;
    grounded: number;
    has_source: number;
    unsupported_reason: string | null;
}

export function getCachedExplanation(noteId: string, locale: string, hash: string): ExplainResult | null {
    const row = getDb()
        .prepare(`SELECT hint, explanation, grounded, has_source, unsupported_reason
                  FROM note_explanations WHERE note_id = ? AND locale = ? AND content_hash = ?`)
        .get(noteId, locale, hash) as Row | undefined;
    if (!row) return null;
    return {
        hint: row.hint,
        explanation: row.explanation,
        grounded: row.grounded === 1,
        has_source: row.has_source === 1,
        unsupported_reason: row.unsupported_reason,
    };
}

export function saveExplanation(noteId: string, locale: string, hash: string, result: ExplainResult): void {
    const db = getDb();
    // A note that only exists in the cloud (or was just deleted) has no row to
    // hang the cache on; skip rather than trip the foreign key.
    if (!db.prepare('SELECT 1 FROM notes WHERE id = ?').get(noteId)) return;
    db.prepare(`INSERT INTO note_explanations
                    (note_id, locale, content_hash, hint, explanation, grounded, has_source, unsupported_reason, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (note_id, locale, content_hash) DO UPDATE SET
                    hint = excluded.hint, explanation = excluded.explanation, grounded = excluded.grounded,
                    has_source = excluded.has_source, unsupported_reason = excluded.unsupported_reason,
                    created_at = excluded.created_at`)
        .run(noteId, locale, hash, result.hint, result.explanation, result.grounded ? 1 : 0,
            result.has_source ? 1 : 0, result.unsupported_reason, new Date().toISOString());
}
