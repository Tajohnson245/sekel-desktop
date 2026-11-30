/**
 * Quality flags for AI drafts (SEKEL-165).
 *
 * AI cards are about as good as hand-made ones once someone curates them, and
 * a flood when nobody does (~4.8% hallucinated, ~21.5% needing density edits
 * in a peer-reviewed med-ed study). These cheap, explainable heuristics point
 * the reviewer at the drafts most likely to need work — Wozniak's minimum
 * information principle (one fact per card, no enumerations) plus duplicate,
 * leak and grounding checks. They never block anything; they sort and label.
 *
 * Pure functions, unit-tested in __tests__/draftQuality.test.ts.
 */

import {
    clozeAnswers, clozeQuestion, hasCloze, jaccard, keyTerms, normalizeForSimilarity, stem, stemSet,
    toPlainText, trigrams, wordCount,
} from './textTerms';
import { cardTerms, isGrounded } from './sourceLink';

export const LONG_ANSWER_WORDS = 20;
export const LIST_MIN_ITEMS = 3;
export const DUPLICATE_SIMILARITY = 0.8;

export type DraftFlagKind = 'long_answer' | 'list' | 'duplicate' | 'answer_leak' | 'not_in_source';

/** Display order, most actionable first. */
export const FLAG_ORDER: readonly DraftFlagKind[] = ['not_in_source', 'answer_leak', 'duplicate', 'list', 'long_answer'];

export interface DraftFlag {
    kind: DraftFlagKind;
    /** For 'duplicate': whether it matches a card already in the deck or another draft. */
    against?: 'deck' | 'draft';
}

export interface DraftLike {
    id: string;
    front: string;
    back: string;
    format?: string | null;
    source_doc_name?: string | null;
    source_excerpt?: string | null;
}

// Formats whose answer is a structure by design (options + explanation, a
// comparison table, a verdict + reason): length / list / leak checks would
// flag every one of them, so only duplicate and grounding checks apply.
const STRUCTURED_FORMATS = new Set(['multiple-choice', 'compare-contrast', 'true-false']);

function isStructured(d: Pick<DraftLike, 'format'>): boolean {
    return !!d.format && STRUCTURED_FORMATS.has(d.format);
}

function isCloze(d: Pick<DraftLike, 'format' | 'front'>): boolean {
    return d.format === 'cloze' || hasCloze(d.front);
}

/** The answer as the learner reads it (a cloze card's back is its deletion). */
export function answerText(d: Pick<DraftLike, 'front' | 'back' | 'format'>): string {
    return toPlainText(d.back);
}

/**
 * Items of an enumerated answer, or [] when it isn't one: an HTML list, bullet
 * / numbered lines, or an inline "a, b and c" run of short items.
 */
export function listItems(html: string): string[] {
    if (!html) return [];
    const li = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => toPlainText(m[1])).filter(Boolean);
    if (li.length >= LIST_MIN_ITEMS) return li;

    const plain = toPlainText(html);
    const bulletRe = /^\s*(?:[-•*▪◦]|\d{1,2}[.)]|[a-z][.)])\s+(.+)$/i;
    const bullets = plain.split('\n').map((l) => bulletRe.exec(l)?.[1]?.trim()).filter((x): x is string => !!x);
    if (bullets.length >= LIST_MIN_ITEMS) return bullets;

    // Inline enumeration, optionally after a "Three causes:" lead-in.
    const single = plain.replace(/\n+/g, ' ').trim();
    const body = single.includes(':') ? single.slice(single.indexOf(':') + 1) : single;
    const trimmed = body.replace(/[.;]\s*$/, '').trim();
    if (!trimmed || /[.!?]\s+\S/.test(trimmed)) return []; // several sentences: prose, not a list
    const parts = trimmed
        .split(/\s*[,;]\s*/)
        .flatMap((p, i, arr) => (i === arr.length - 1 ? p.split(/\s+(?:and|or|&)\s+/i) : [p]))
        .map((p) => p.replace(/^(?:and|or)\s+/i, '').trim())
        .filter(Boolean);
    if (parts.length >= LIST_MIN_ITEMS && parts.every((p) => wordCount(p) <= 6)) return parts;
    return [];
}

export function isLongAnswer(d: Pick<DraftLike, 'front' | 'back' | 'format'>): boolean {
    if (isStructured(d)) return false;
    return wordCount(answerText(d)) > LONG_ANSWER_WORDS;
}

export function isListAnswer(d: Pick<DraftLike, 'front' | 'back' | 'format'>): boolean {
    if (isStructured(d) || isCloze(d)) return false;
    return listItems(d.back).length >= LIST_MIN_ITEMS;
}

/** Does the question give its own answer away? */
export function leaksAnswer(d: Pick<DraftLike, 'front' | 'back' | 'format'>): boolean {
    if (isStructured(d)) return false;
    const question = isCloze(d) ? clozeQuestion(d.front) : toPlainText(d.front);
    const { answer } = cardTerms(d.front, d.back, d.format);
    if (answer.length === 0) return false;
    const q = normalizeForSimilarity(question);
    const a = normalizeForSimilarity(isCloze(d) ? answer.join(' ') : answerText(d));
    if (a.length >= 4 && ` ${q} `.includes(` ${a} `)) return true;
    // Every key term of a short answer is already in the question.
    if (answer.length > 4) return false;
    const qStems = stemSet(question);
    return answer.every((t) => qStems.has(stem(t)));
}

export function notInSource(d: DraftLike): boolean {
    if (!d.source_doc_name) return false; // not generated from a document
    return !isGrounded(d.front, d.back, d.source_excerpt, d.format);
}

/** Text compared for near-duplicates: the visible question. */
export function duplicateKey(front: string): string {
    return toPlainText(front);
}

interface Fingerprint {
    grams: Set<string>;
    /** For cloze cards, what is hidden: overlapping clozes share a text but hide different items. */
    hidden: string | null;
}

function fingerprint(front: string): Fingerprint {
    return {
        grams: trigrams(duplicateKey(front)),
        hidden: hasCloze(front) ? normalizeForSimilarity(clozeAnswers(front)) : null,
    };
}

function similar(a: Fingerprint, b: Fingerprint): boolean {
    if (a.hidden !== null && b.hidden !== null && a.hidden !== b.hidden) return false;
    // Jaccard ≥ t needs the smaller set to be ≥ t of the larger: skip early.
    const [s, l] = a.grams.size <= b.grams.size ? [a.grams.size, b.grams.size] : [b.grams.size, a.grams.size];
    if (l === 0 || s / l < DUPLICATE_SIMILARITY) return false;
    return jaccard(a.grams, b.grams) >= DUPLICATE_SIMILARITY;
}

/**
 * Flags for every draft, keyed by id. `drafts` should be in creation order:
 * of two near-identical drafts only the later one is flagged, so accepting
 * the first is never discouraged. `existingFronts` are the target deck's
 * cards (front field HTML).
 */
export function assessDrafts(drafts: DraftLike[], existingFronts: string[] = []): Map<string, DraftFlag[]> {
    const deckPrints = existingFronts.filter((f) => toPlainText(f).length > 0).map(fingerprint);
    const seen: Fingerprint[] = [];
    const out = new Map<string, DraftFlag[]>();
    for (const d of drafts) {
        const flags: DraftFlag[] = [];
        if (notInSource(d)) flags.push({ kind: 'not_in_source' });
        if (leaksAnswer(d)) flags.push({ kind: 'answer_leak' });
        const fp = fingerprint(d.front);
        if (fp.grams.size > 3) {
            if (deckPrints.some((p) => similar(fp, p))) flags.push({ kind: 'duplicate', against: 'deck' });
            else if (seen.some((p) => similar(fp, p))) flags.push({ kind: 'duplicate', against: 'draft' });
        }
        if (isListAnswer(d)) flags.push({ kind: 'list' });
        else if (isLongAnswer(d)) flags.push({ kind: 'long_answer' });
        seen.push(fp);
        out.set(d.id, flags);
    }
    return out;
}

/** Flagged drafts first (stable within each group). */
export function sortFlaggedFirst<T extends { id: string }>(drafts: T[], flags: Map<string, DraftFlag[]>): T[] {
    const flagged: T[] = [];
    const clean: T[] = [];
    for (const d of drafts) ((flags.get(d.id)?.length ?? 0) > 0 ? flagged : clean).push(d);
    return [...flagged, ...clean];
}

export interface SplitDraft {
    front: string;
    back: string;
    format: 'cloze';
}

function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * "Split into cloze": one card per list item. Each card shows the question and
 * the whole list with one item hidden (an overlapping cloze), so every item is
 * recalled on its own card but still in context. [] when the answer isn't a list.
 */
export function splitListIntoCloze(d: Pick<DraftLike, 'front' | 'back' | 'format'>): SplitDraft[] {
    const items = listItems(d.back);
    if (items.length < LIST_MIN_ITEMS) return [];
    const question = escapeHtml(toPlainText(d.front).replace(/\s+/g, ' ').trim());
    return items.map((target, i) => {
        const lis = items
            .map((item, j) => `<li>${j === i ? `{{c1::${escapeHtml(item)}}}` : escapeHtml(item)}</li>`)
            .join('');
        return { front: `${question}<ul>${lis}</ul>`, back: escapeHtml(target), format: 'cloze' as const };
    });
}

/**
 * Terms to highlight in the source excerpt: what the answer adds beyond the
 * question (falling back to all answer terms, then the question's).
 */
export function answerHighlightTerms(d: Pick<DraftLike, 'front' | 'back' | 'format'>): string[] {
    const { answer, question } = cardTerms(d.front, d.back, d.format);
    const asked = new Set(question.map(stem));
    const added = answer.filter((t) => !asked.has(stem(t)));
    if (added.length > 0) return added;
    return answer.length > 0 ? answer : keyTerms(question.join(' '));
}
