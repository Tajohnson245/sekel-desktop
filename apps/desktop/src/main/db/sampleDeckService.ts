/**
 * Inserts a bundled sample deck (SEKEL-166) through the normal deck / note
 * creation services, so it syncs and studies like any deck the user made.
 */

import { getDb } from './index';
import { createDeck, createNoteWithCards } from './service';
import { basicNoteTypeId } from './draftService';
import { findSampleDeck, localizeSampleDeck } from '../../lib/sampleDecks';

export interface SampleDeckResult {
    deckId: string;
    deckName: string;
    cardCount: number;
}

/**
 * Creates the sample deck `sampleId` for `userId` in `language` (English when
 * there's no translation): one Basic note per card, all new and due now, in
 * the JSON's order. All or nothing.
 */
export function insertSampleDeck(userId: string, sampleId: string, language: string | null): SampleDeckResult {
    const sample = findSampleDeck(sampleId);
    if (!sample) throw new Error(`insertSampleDeck: unknown sample deck "${sampleId}"`);
    const content = localizeSampleDeck(sample, language);
    const db = getDb();
    const setDue = db.prepare('UPDATE cards SET due = ? WHERE id = ?');

    let result!: SampleDeckResult;
    db.transaction(() => {
        const deck = createDeck({
            user_id: userId,
            name: content.name,
            description: content.description,
            algorithm: 'fsrs',
            parent_id: null,
            anki_id: null,
        });
        const noteTypeId = basicNoteTypeId(userId);
        // Due a second apart, all already due: the study queue (due ASC) then
        // shows the cards in the order they were written.
        const base = Date.now() - content.cards.length * 1000;
        content.cards.forEach((card, i) => {
            const { cards } = createNoteWithCards({
                user_id: userId,
                deck_id: deck.id,
                note_type_id: noteTypeId,
                fields: { Front: card.front, Back: card.back },
                tags: sample.tags,
            }, 1);
            for (const c of cards) setDue.run(new Date(base + i * 1000).toISOString(), c.id);
        });
        result = { deckId: deck.id, deckName: deck.name, cardCount: content.cards.length };
    })();
    return result;
}
