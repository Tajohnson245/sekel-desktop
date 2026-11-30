/**
 * Quality flags for AI-written multiple-choice question drafts (SEKEL-172),
 * the MCQ counterpart of draftQuality.ts (SEKEL-165). Cheap, explainable
 * checks for the item-writing flaws that matter most (NBME item-writing
 * guide; Haladyna et al.): an answer the source doesn't support, options a
 * test-wise learner can eliminate or that duplicate each other, "all / none
 * of the above", a stem that gives the answer away, a correct option that
 * stands out by length, and near-duplicate questions. They never block
 * anything; they sort and label.
 *
 * Pure functions, unit-tested in __tests__/questionQuality.test.ts.
 */

import { isGrounded } from './sourceLink';
import { jaccard, normalizeForSimilarity, trigrams, wordCount } from './textTerms';

export type QuestionFlagKind =
    | 'answer_not_in_source'
    | 'duplicate_options'
    | 'all_none_above'
    | 'answer_in_stem'
    | 'length_cue'
    | 'duplicate';

/** Display order, most actionable first. */
export const QUESTION_FLAG_ORDER: readonly QuestionFlagKind[] = [
    'answer_not_in_source', 'duplicate_options', 'all_none_above', 'answer_in_stem', 'duplicate', 'length_cue',
];

/** Flags that mean the item is probably wrong or unanswerable (shown in red). */
export const SEVERE_QUESTION_FLAGS: ReadonlySet<QuestionFlagKind> = new Set(['answer_not_in_source', 'duplicate_options', 'all_none_above']);

export interface QuestionFlag {
    kind: QuestionFlagKind;
    /** For 'duplicate': a question already in the bank, or another draft. */
    against?: 'bank' | 'draft';
}

export interface QuestionLike {
    id: string;
    stem: string;
    choices: string[];
    correct_index: number;
    source_doc_name?: string | null;
    source_excerpt?: string | null;
}

export const OPTION_SIMILARITY = 0.85;
export const STEM_SIMILARITY = 0.8;
/** The correct option is a "length cue" when it is this much longer than every distractor… */
export const LENGTH_CUE_RATIO = 1.75;
/** …and at least this many words. */
export const LENGTH_CUE_MIN_WORDS = 6;

const ALL_NONE_RE = /\b(all|none|both|neither)\s+of\s+(the\s+)?(above|these|those|options|answers|choices)\b|\b(alle|keine)\s+der\s+(oben|genannten)|\b(todas|ninguna)\s+(de\s+)?(las\s+)?anteriores\b|\b(toutes|aucune)\s+(les\s+)?(réponses\s+)?(ci-dessus|précédentes)\b|以上(都|皆|均)(是|对|不是|不对)|以上(全部|皆非)/i;
const AB_RE = /^\s*(both\s+)?[a-e]\s+(and|&)\s+[a-e]\s*$/i;

export function correctChoice(q: Pick<QuestionLike, 'choices' | 'correct_index'>): string {
    return q.choices[q.correct_index] ?? '';
}

export function hasAllNoneOption(q: Pick<QuestionLike, 'choices'>): boolean {
    return q.choices.some((c) => ALL_NONE_RE.test(c) || AB_RE.test(c));
}

/** Two options that are the same answer in different words / casing. */
export function hasDuplicateOptions(q: Pick<QuestionLike, 'choices'>): boolean {
    // A leading article doesn't make a different answer ("Loop of Henle" / "The loop of Henle").
    const norm = q.choices.map((c) => normalizeForSimilarity(c).replace(/^(the|a|an|der|die|das|el|la|los|las|le|les|l)\s+/, ''));
    const grams = norm.map((n) => trigrams(n));
    for (let i = 0; i < norm.length; i++) {
        for (let j = i + 1; j < norm.length; j++) {
            if (!norm[i] || !norm[j]) continue;
            if (norm[i] === norm[j]) return true;
            if (Math.min(norm[i].length, norm[j].length) < 6 || jaccard(grams[i], grams[j]) < OPTION_SIMILARITY) continue;
            // Same words in another order is a different answer ("stimulates insulin and inhibits
            // glucagon" vs "stimulates glucagon and inhibits insulin"): a classic, fair distractor.
            const wi = norm[i].split(' ');
            const wj = norm[j].split(' ');
            if (wi.length === wj.length && [...wi].sort().join(' ') === [...wj].sort().join(' ')) continue;
            return true;
        }
    }
    return false;
}

/** The correct option, word for word, is in the stem. */
export function answerInStem(q: Pick<QuestionLike, 'stem' | 'choices' | 'correct_index'>): boolean {
    const a = normalizeForSimilarity(correctChoice(q));
    if (a.length < 4) return false;
    return ` ${normalizeForSimilarity(q.stem)} `.includes(` ${a} `);
}

/** The correct option is conspicuously the longest (a classic test-wise cue). */
export function hasLengthCue(q: Pick<QuestionLike, 'choices' | 'correct_index'>): boolean {
    const words = q.choices.map((c) => wordCount(c));
    const right = words[q.correct_index] ?? 0;
    if (right < LENGTH_CUE_MIN_WORDS) return false;
    const longestOther = Math.max(0, ...words.filter((_, i) => i !== q.correct_index));
    return longestOther > 0 && right >= longestOther * LENGTH_CUE_RATIO;
}

/** Generated from a document, but the excerpt doesn't contain the correct answer's terms. */
export function answerNotInSource(q: QuestionLike): boolean {
    if (!q.source_doc_name) return false;
    return !isGrounded(q.stem, correctChoice(q), q.source_excerpt);
}

/**
 * Flags for every draft, keyed by id. `drafts` in creation order: of two
 * near-identical drafts only the later one is flagged. `bankStems` are the
 * stems of questions already in the bank.
 */
export function assessQuestions(drafts: QuestionLike[], bankStems: string[] = []): Map<string, QuestionFlag[]> {
    const bank = bankStems.map((s) => trigrams(s)).filter((g) => g.size > 3);
    const seen: Set<string>[] = [];
    const out = new Map<string, QuestionFlag[]>();
    const similar = (a: Set<string>, b: Set<string>) => jaccard(a, b) >= STEM_SIMILARITY;
    for (const q of drafts) {
        const flags: QuestionFlag[] = [];
        if (answerNotInSource(q)) flags.push({ kind: 'answer_not_in_source' });
        if (hasDuplicateOptions(q)) flags.push({ kind: 'duplicate_options' });
        if (hasAllNoneOption(q)) flags.push({ kind: 'all_none_above' });
        if (answerInStem(q)) flags.push({ kind: 'answer_in_stem' });
        const g = trigrams(q.stem);
        if (g.size > 3) {
            if (bank.some((b) => similar(g, b))) flags.push({ kind: 'duplicate', against: 'bank' });
            else if (seen.some((b) => similar(g, b))) flags.push({ kind: 'duplicate', against: 'draft' });
        }
        if (hasLengthCue(q)) flags.push({ kind: 'length_cue' });
        seen.push(g);
        out.set(q.id, flags.sort((a, b) => QUESTION_FLAG_ORDER.indexOf(a.kind) - QUESTION_FLAG_ORDER.indexOf(b.kind)));
    }
    return out;
}
