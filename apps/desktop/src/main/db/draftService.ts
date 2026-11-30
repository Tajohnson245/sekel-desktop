/**
 * Batch draft operations for the curated drafts review (SEKEL-165): save a
 * whole generation run at once, reject / restore a selection, and accept a
 * selection into a deck as real notes that keep their format and source link.
 */

import { randomUUID } from 'node:crypto';
import { getDb } from './index';
import { createNoteWithCards, saveDraft } from './service';
import { DEFAULT_NOTE_TYPES } from '../../lib/types';
import type { DraftCard, DraftCardInsert, NoteSource } from '@sekel/db';

/** Tags every accepted AI draft carries (same as the old single-draft promote). */
export const ACCEPTED_DRAFT_TAGS = ['ai-generated', 'from-draft'];

/**
 * Inserts drafts in one transaction. Without explicit `created_at`s each draft
 * gets a distinct millisecond so the run keeps its order (newest-first lists
 * and the duplicate check both depend on it).
 */
export function saveDrafts(userId: string, drafts: DraftCardInsert[]): DraftCard[] {
    const db = getDb();
    const base = Date.now();
    const out: DraftCard[] = [];
    db.transaction(() => {
        drafts.forEach((d, i) => {
            out.push(saveDraft(userId, {
                ...d,
                created_at: d.created_at ?? new Date(base + i).toISOString(),
            }));
        });
    })();
    return out;
}

/** Deletes the given drafts (own rows only). Returns how many were removed. */
export function deleteDrafts(userId: string, ids: string[]): number {
    if (ids.length === 0) return 0;
    const db = getDb();
    const stmt = db.prepare('DELETE FROM card_drafts WHERE id = ? AND user_id = ?');
    let n = 0;
    db.transaction(() => {
        for (const id of ids) n += stmt.run(id, userId).changes;
    })();
    return n;
}

/** The user's Basic note type id, created on first use. Also used by the sample decks. */
export function basicNoteTypeId(userId: string): string {
    const db = getDb();
    const row = db.prepare("SELECT id FROM note_types WHERE user_id = ? AND name = 'Basic' ORDER BY created_at LIMIT 1")
        .get(userId) as { id: string } | undefined;
    if (row) return row.id;
    const basic = DEFAULT_NOTE_TYPES[0];
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
        INSERT INTO note_types (id, user_id, name, fields, card_templates, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, userId, basic.name, JSON.stringify(basic.fields), JSON.stringify(basic.card_templates), now, now);
    return id;
}

export interface AcceptDraftsResult {
    /** Ids of the cards created, for exam classification. */
    cardIds: string[];
    accepted: number;
}

/**
 * Turns drafts into notes in `deckId` (one card each, Basic note type, the
 * draft's format and source columns carried over) and deletes the drafts —
 * all or nothing. Drafts that aren't the user's are skipped.
 */
export function acceptDrafts(userId: string, ids: string[], deckId: string): AcceptDraftsResult {
    const db = getDb();
    const deck = db.prepare('SELECT id FROM decks WHERE id = ? AND user_id = ?').get(deckId, userId);
    if (!deck) throw new Error('acceptDrafts: deck not found');
    const result: AcceptDraftsResult = { cardIds: [], accepted: 0 };
    if (ids.length === 0) return result;

    const getDraft = db.prepare('SELECT * FROM card_drafts WHERE id = ? AND user_id = ?');
    const del = db.prepare('DELETE FROM card_drafts WHERE id = ?');
    db.transaction(() => {
        const noteTypeId = basicNoteTypeId(userId);
        for (const id of ids) {
            const d = getDraft.get(id, userId) as DraftCard | undefined;
            if (!d) continue;
            const { cards } = createNoteWithCards({
                user_id: userId,
                deck_id: deckId,
                note_type_id: noteTypeId,
                fields: { Front: d.front, Back: d.back },
                tags: ACCEPTED_DRAFT_TAGS,
                format: d.format ?? null,
                source_doc_name: d.source_doc_name ?? null,
                source_ref: d.source_ref ?? null,
                source_excerpt: d.source_excerpt ?? null,
            }, 1);
            result.cardIds.push(...cards.map((c) => c.id));
            del.run(id);
            result.accepted++;
        }
    })();
    return result;
}

/** A note's source link, or null when it has none (hand-made / imported). */
export function fetchNoteSource(noteId: string): NoteSource | null {
    const row = getDb()
        .prepare('SELECT source_doc_name, source_ref, source_excerpt FROM notes WHERE id = ?')
        .get(noteId) as NoteSource | undefined;
    if (!row) return null;
    if (!row.source_doc_name && !row.source_excerpt) return null;
    return row;
}
