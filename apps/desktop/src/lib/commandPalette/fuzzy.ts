/**
 * Tiny fuzzy matcher for the command palette (SEKEL-164). No dependency: the
 * palette searches a few hundred strings at most, so a straightforward scorer
 * is fast enough and easy to reason about.
 *
 * Tiers (higher wins, and a lower tier can never outrank a higher one once
 * boosts are added, see rank.ts):
 *   exact            1000
 *   prefix            800
 *   word prefix       600   ("stat" in "Open statistics")
 *   substring         400
 *   subsequence    1..300   ("stdk" in "Study deck"), tighter = higher
 */

export const MATCH_TIER = {
    exact: 1000,
    prefix: 800,
    wordPrefix: 600,
    substring: 400,
    fuzzyMax: 300,
} as const;

/** Lowercase, strip diacritics, collapse whitespace. */
export function normalize(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

const WORD_SPLIT = /[\s\-_/·:.,()]+/;

/**
 * Score how well `query` matches `text`. Returns null for no match.
 * Both are normalized here; pass raw strings.
 */
export function scoreMatch(query: string, text: string): number | null {
    const q = normalize(query);
    const s = normalize(text);
    if (!q) return 0;
    if (!s) return null;
    if (s === q) return MATCH_TIER.exact;
    if (s.startsWith(q)) {
        // Shorter targets are a better prefix match ("Stat" → "Statistics" before "Statistics: retention").
        return MATCH_TIER.prefix + Math.max(0, 50 - (s.length - q.length));
    }
    const words = s.split(WORD_SPLIT).filter(Boolean);
    const wordIdx = words.findIndex((w) => w.startsWith(q));
    if (wordIdx >= 0) return MATCH_TIER.wordPrefix + Math.max(0, 40 - wordIdx * 5);
    // Multi-word query where every query word prefixes some target word, in order.
    const qWords = q.split(' ').filter(Boolean);
    if (qWords.length > 1 && wordsPrefixInOrder(qWords, words)) return MATCH_TIER.wordPrefix - 50;
    const idx = s.indexOf(q);
    if (idx >= 0) return MATCH_TIER.substring + Math.max(0, 40 - idx);
    return subsequenceScore(q.replace(/ /g, ''), s);
}

function wordsPrefixInOrder(qWords: string[], words: string[]): boolean {
    let wi = 0;
    for (const qw of qWords) {
        while (wi < words.length && !words[wi].startsWith(qw)) wi++;
        if (wi === words.length) return false;
        wi++;
    }
    return true;
}

/**
 * Every query char appears in order. Score rewards contiguous runs and
 * matches at word starts, and penalises gaps. Clamped to 1..fuzzyMax.
 */
function subsequenceScore(q: string, s: string): number | null {
    if (q.length === 0) return 0;
    if (q.length > s.length) return null;
    let score = 0;
    let si = 0;
    let prev = -2;
    let firstAt = -1;
    for (let qi = 0; qi < q.length; qi++) {
        const ch = q[qi];
        let found = -1;
        while (si < s.length) {
            if (s[si] === ch) { found = si; break; }
            si++;
        }
        if (found < 0) return null;
        if (firstAt < 0) firstAt = found;
        const atWordStart = found === 0 || WORD_SPLIT.test(s[found - 1]);
        score += 10;
        if (found === prev + 1) score += 15;
        if (atWordStart) score += 20;
        score -= Math.min(10, found - prev - 1);
        prev = found;
        si = found + 1;
    }
    score -= Math.min(30, firstAt);
    // Too spread out to be meaningful ("stat" across "Settings: Account").
    const span = prev - firstAt + 1;
    if (span > q.length * 3) return null;
    const max = MATCH_TIER.fuzzyMax;
    return Math.max(1, Math.min(max, Math.round((score / (q.length * 45)) * max)));
}

/** Best score of a query across a label and its aliases. */
export function bestScore(query: string, candidates: readonly string[]): number | null {
    let best: number | null = null;
    for (const c of candidates) {
        const sc = scoreMatch(query, c);
        if (sc !== null && (best === null || sc > best)) best = sc;
    }
    return best;
}
