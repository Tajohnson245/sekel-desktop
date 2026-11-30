import { getDb } from './index';

/**
 * Card-text search for the command palette (SEKEL-164): a LIMIT-ed LIKE over
 * the user's note fields, newest-edited first. Notes are the searchable unit
 * (one note can produce several cards); the palette opens the note's deck.
 */

export interface NoteSearchHit {
    noteId: string;
    deckId: string;
    deckName: string;
    /** Plain-text excerpt around the match. */
    snippet: string;
}

export const NOTE_SEARCH_LIMIT = 20;
export const NOTE_SEARCH_MIN_CHARS = 2;

/** Escape LIKE wildcards; pair with ESCAPE '\'. */
export function escapeLike(text: string): string {
    return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** HTML → plain text, enough for a one-line excerpt. */
export function toPlainText(html: string): string {
    return html
        .replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, ' ')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
}

/** The field text that contains the query, trimmed to ~`width` chars around it. */
export function buildSnippet(fieldsJson: string, query: string, width = 90): string | null {
    let fields: Record<string, unknown>;
    try {
        const parsed: unknown = JSON.parse(fieldsJson);
        if (!parsed || typeof parsed !== 'object') return null;
        fields = parsed as Record<string, unknown>;
    } catch {
        return null;
    }
    const q = query.toLowerCase();
    const texts = Object.values(fields)
        .filter((v): v is string => typeof v === 'string')
        .map(toPlainText)
        .filter(Boolean);
    const hit = texts.find((x) => x.toLowerCase().includes(q));
    // The LIKE matched raw JSON/HTML (e.g. inside a tag): not a real text hit.
    if (!hit) return null;
    if (hit.length <= width) return hit;
    const at = hit.toLowerCase().indexOf(q);
    const start = Math.max(0, Math.min(at - Math.floor((width - q.length) / 2), hit.length - width));
    return `${start > 0 ? '…' : ''}${hit.slice(start, start + width).trim()}${start + width < hit.length ? '…' : ''}`;
}

export function searchNotes(userId: string, query: string, limit = NOTE_SEARCH_LIMIT): NoteSearchHit[] {
    const q = query.trim();
    if (!userId || q.length < NOTE_SEARCH_MIN_CHARS) return [];
    const cap = Math.max(1, Math.min(NOTE_SEARCH_LIMIT, Math.floor(limit)));
    // Over-fetch a little: some LIKE hits are inside markup and get dropped.
    const rows = getDb().prepare(`
        SELECT n.id AS noteId, n.deck_id AS deckId, d.name AS deckName, n.fields AS fields
        FROM notes n
        JOIN decks d ON d.id = n.deck_id
        WHERE n.user_id = ? AND n.fields LIKE ? ESCAPE '\\'
        ORDER BY n.updated_at DESC
        LIMIT ?
    `).all(userId, `%${escapeLike(q)}%`, cap * 3) as { noteId: string; deckId: string; deckName: string; fields: string }[];
    const hits: NoteSearchHit[] = [];
    for (const r of rows) {
        const snippet = buildSnippet(r.fields, q);
        if (snippet === null) continue;
        hits.push({ noteId: r.noteId, deckId: r.deckId, deckName: r.deckName, snippet });
        if (hits.length >= cap) break;
    }
    return hits;
}
