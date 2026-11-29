/**
 * Bundled sample decks (SEKEL-166) — a first review in one click for someone
 * with no cards yet. NN/g: empty states with direct paths to the key task beat
 * forced tutorials, so the empty Decks / Dashboard screens offer "Start with a
 * sample deck for {exam}" next to import and generate.
 *
 * The decks are JSON shipped inside the app bundle (src/resources/sample-decks).
 * USMLE Step 1 users get a starter deck of exam facts; everyone else gets
 * "How SEKEL works", which teaches the app while they practise reviewing.
 */
import usmleStep1 from '../resources/sample-decks/usmle-step1.json';
import howSekelWorks from '../resources/sample-decks/how-sekel-works.json';

export interface SampleCard {
    front: string;
    back: string;
}

export interface SampleDeckLocale {
    name: string;
    description: string;
    cards: SampleCard[];
}

export interface SampleDeck {
    id: string;
    version: number;
    /** Exams this deck is offered for; empty = the generic fallback. */
    examKeys: string[];
    tags: string[];
    /** Per-language content; `en` is required and the fallback. */
    locales: Record<string, SampleDeckLocale>;
}

export const SAMPLE_DECKS: readonly SampleDeck[] = [usmleStep1 as SampleDeck, howSekelWorks as SampleDeck];

export const FALLBACK_SAMPLE_DECK_ID = 'how-sekel-works';

export function findSampleDeck(id: string): SampleDeck | undefined {
    return SAMPLE_DECKS.find((d) => d.id === id);
}

/** The sample deck to offer for an exam: its own deck if one exists, else "How SEKEL works". */
export function sampleDeckForExam(examKey: string | null | undefined): SampleDeck {
    const own = examKey ? SAMPLE_DECKS.find((d) => d.examKeys.includes(examKey)) : undefined;
    return own ?? findSampleDeck(FALLBACK_SAMPLE_DECK_ID)!;
}

/** The deck's content in `language` ('de-DE' → 'de'), falling back to English. */
export function localizeSampleDeck(deck: SampleDeck, language: string | null | undefined): SampleDeckLocale {
    const base = (language ?? '').toLowerCase().split(/[-_]/)[0];
    return deck.locales[base] ?? deck.locales.en;
}

/**
 * Problems with a sample deck definition (empty = valid): required fields,
 * non-empty text, and no duplicate fronts within a language. Guards the JSON
 * in tests so a bad edit can't ship.
 */
export function validateSampleDeck(deck: SampleDeck): string[] {
    const problems: string[] = [];
    if (!deck.id || !/^[a-z0-9-]+$/.test(deck.id)) problems.push('id');
    if (!Number.isInteger(deck.version) || deck.version < 1) problems.push('version');
    if (!Array.isArray(deck.examKeys)) problems.push('examKeys');
    if (!Array.isArray(deck.tags) || deck.tags.length === 0) problems.push('tags');
    if (!deck.locales?.en) problems.push('locales.en');
    for (const [lang, loc] of Object.entries(deck.locales ?? {})) {
        if (!loc.name?.trim()) problems.push(`${lang}.name`);
        if (!loc.description?.trim()) problems.push(`${lang}.description`);
        if (!Array.isArray(loc.cards) || loc.cards.length === 0) {
            problems.push(`${lang}.cards`);
            continue;
        }
        const fronts = new Set<string>();
        loc.cards.forEach((c, i) => {
            if (!c.front?.trim()) problems.push(`${lang}.cards[${i}].front`);
            if (!c.back?.trim()) problems.push(`${lang}.cards[${i}].back`);
            const key = c.front?.trim().toLowerCase();
            if (key && fronts.has(key)) problems.push(`${lang}.cards[${i}].duplicate`);
            if (key) fronts.add(key);
        });
        // Translations must teach the same cards as the English original.
        if (lang !== 'en' && deck.locales.en && loc.cards.length !== deck.locales.en.cards.length) {
            problems.push(`${lang}.cards.length`);
        }
    }
    return problems;
}
