/**
 * Small, dependency-free text helpers shared by the draft quality checks
 * (lib/draftQuality.ts) and the source-link grounding (lib/sourceLink.ts).
 * Pure functions — no DOM, no Electron — so they run in the main process,
 * the renderer and vitest alike.
 */

const CLOZE_RE = /\{\{c\d+::(.*?)(?:::[^}]*)?\}\}/g;

const ENTITIES: Record<string, string> = {
    '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'",
};

/** Card HTML → plain text: cloze markers unwrapped, tags dropped, entities decoded. */
export function toPlainText(html: string | null | undefined): string {
    if (!html) return '';
    return html
        .replace(CLOZE_RE, '$1')
        .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)\b[^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&[a-z#0-9]+;/gi, (m) => ENTITIES[m.toLowerCase()] ?? ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\s*\n\s*/g, '\n')
        .trim();
}

/** The text a cloze card hides ({{c1::x}} → x), joined by spaces. */
export function clozeAnswers(html: string | null | undefined): string {
    if (!html) return '';
    const out: string[] = [];
    for (const m of html.matchAll(CLOZE_RE)) out.push(m[1]);
    return out.join(' ');
}

/** A cloze front with its deletions removed — what the learner actually sees. */
export function clozeQuestion(html: string | null | undefined): string {
    if (!html) return '';
    return toPlainText(html.replace(CLOZE_RE, ' '));
}

export function hasCloze(html: string | null | undefined): boolean {
    return !!html && /\{\{c\d+::/.test(html);
}

export function wordCount(text: string): number {
    const t = text.trim();
    return t ? t.split(/\s+/).length : 0;
}

// Short English stop list: enough to keep "the / of / which" from counting as
// shared content. Non-English text simply keeps more terms, which only makes
// the checks stricter, never looser.
const STOP_WORDS = new Set((
    'a an the and or but nor of to in on at by for from with without into onto over under about above below ' +
    'between among through during before after than then that this these those there here which who whom whose ' +
    'what when where why how is are was were be been being am do does did done has have had having can could ' +
    'should would may might must shall will not no yes it its it\'s they them their theirs he she him her his hers ' +
    'we us our you your i me my as so such very also more most less least many much some any each every all both ' +
    'either neither other another same own only just via per vs versus etc e.g i.e true false answer question ' +
    'following called known used use uses using one two three'
).split(/\s+/));

/** Lower-cased word tokens (letters/digits in any script). */
export function tokens(text: string): string[] {
    return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Content-bearing terms: no stop words, ≥3 letters (any token with a digit counts). */
export function keyTerms(text: string): string[] {
    const seen = new Set<string>();
    for (const tok of tokens(text)) {
        if (STOP_WORDS.has(tok)) continue;
        if (tok.length < 3 && !/\d/.test(tok)) continue;
        seen.add(tok);
    }
    return [...seen];
}

/**
 * Crude stem: long words compare on their first 6 letters (secreted ≈
 * secretion, inhibits ≈ inhibition) while glucose ≠ glucokinase; short words
 * drop a plural "s" (cells ≈ cell).
 */
export function stem(term: string): string {
    if (term.length >= 7) return term.slice(0, 6);
    return term.length > 3 ? term.replace(/s$/, '') : term;
}

/** Set of stems for fast "does this term appear" checks. */
export function stemSet(text: string): Set<string> {
    return new Set(tokens(text).map(stem));
}

/** Share of `terms` whose stem appears in `haystack` (0 when there are no terms). */
export function termCoverage(terms: string[], haystack: Set<string>): number {
    if (terms.length === 0) return 0;
    let hit = 0;
    for (const t of terms) if (haystack.has(stem(t))) hit++;
    return hit / terms.length;
}

/** Normalized text for similarity: lower case, letters/digits only, single spaces. */
export function normalizeForSimilarity(text: string): string {
    return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Character trigrams of the normalized text (padded so short strings still compare). */
export function trigrams(text: string): Set<string> {
    const s = `  ${normalizeForSimilarity(text)} `;
    const out = new Set<string>();
    for (let i = 0; i + 3 <= s.length; i++) out.add(s.slice(i, i + 3));
    return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
    if (a.size === 0 && b.size === 0) return 1;
    let inter = 0;
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    for (const x of small) if (large.has(x)) inter++;
    return inter / (a.size + b.size - inter);
}
