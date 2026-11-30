/**
 * Source-linked cards (SEKEL-165).
 *
 * The generation pipeline knows which chunk each card came from (ipc/ai.ts
 * stamps `chunkId`). This module turns that into something a learner can
 * check: the document name, a ≤600-char excerpt of the chunk around the
 * card's key terms (with offsets into the chunk), the slide number when the
 * source was a deck, and a grounding verdict — do the answer's key terms
 * actually appear in that excerpt?
 *
 * Pure functions, unit-tested in __tests__/sourceLink.test.ts.
 */

import { clozeAnswers, hasCloze, keyTerms, stem, stemSet, termCoverage, toPlainText, tokens } from './textTerms';

export const SOURCE_EXCERPT_MAX = 600;
/** Grounded when at least this share of the answer's key terms is in the excerpt. */
export const GROUNDING_MIN_COVERAGE = 0.5;

/** Stored as JSON in notes.source_ref / card_drafts.source_ref. */
export interface SourceRef {
    /** Page number, when the parser exposes pages. */
    page?: number;
    /** Slide number for PowerPoint sources. */
    slide?: number;
    /** Chunk id within the generation run. */
    chunk?: number;
    /** Excerpt offsets within that chunk's text. */
    start?: number;
    end?: number;
}

export interface CardSource {
    source_doc_name: string | null;
    source_ref: string | null;
    source_excerpt: string | null;
}

export interface SourceChunk {
    id: number;
    text: string;
}

export interface ChunkStart {
    /** Document the chunk starts in (from the `--- File: name ---` markers). */
    docName: string | null;
    /** Slide the chunk starts on (PPTX `--- Slide …slideN.xml ---` markers). */
    slide: number | null;
}

// generateGlobalSummary joins documents as "--- File: <name> ---"; parsePptx
// prefixes each slide with "--- Slide ppt/slides/slideN.xml ---".
const FILE_MARKER = /---\s*File:\s*(.+?)\s*---/g;
const SLIDE_MARKER = /---\s*Slide\s+\S*?slide(\d+)\.xml\s*---/g;
const ANY_MARKER = /---\s*(?:File:\s*.+?|Slide\s+\S+?)\s*---/g;

/** Words in a chunk, not counting document / slide marker lines. */
export function substantiveWordCount(text: string): number {
    const t = text.replace(ANY_MARKER, ' ').trim();
    return t ? t.split(/\s+/).length : 0;
}

/**
 * Walks the chunks in document order and records which document (and slide)
 * each one starts in. Run it on the full chunk list, before any chapter
 * filtering, so the file markers aren't lost.
 */
export function chunkStarts(chunks: SourceChunk[], fallbackDocName: string | null = null): Map<number, ChunkStart> {
    const out = new Map<number, ChunkStart>();
    let doc = fallbackDocName;
    let slide: number | null = null;
    for (const chunk of chunks) {
        const text = chunk.text;
        // A chunk that opens with a marker starts in that document / slide.
        const lead = text.trimStart();
        const leadFile = /^---\s*File:\s*(.+?)\s*---/.exec(lead);
        const leadSlide = /^---\s*Slide\s+\S*?slide(\d+)\.xml\s*---/.exec(lead);
        const startDoc = leadFile ? leadFile[1] : doc;
        out.set(chunk.id, { docName: startDoc, slide: leadSlide ? Number(leadSlide[1]) : (leadFile ? null : slide) });
        // State after this chunk = the last markers inside it.
        for (const m of text.matchAll(FILE_MARKER)) { doc = m[1]; slide = null; }
        for (const m of text.matchAll(SLIDE_MARKER)) slide = Number(m[1]);
    }
    return out;
}

/** Document / slide in effect at `offset` inside a chunk. */
export function locateInChunk(text: string, offset: number, start: ChunkStart): ChunkStart {
    let docName = start.docName;
    let slide = start.slide;
    let lastFileAt = -1;
    for (const m of text.matchAll(FILE_MARKER)) {
        if ((m.index ?? 0) > offset) break;
        docName = m[1];
        lastFileAt = m.index ?? 0;
        slide = null;
    }
    for (const m of text.matchAll(SLIDE_MARKER)) {
        const at = m.index ?? 0;
        if (at > offset) break;
        if (at >= lastFileAt) slide = Number(m[1]);
    }
    return { docName, slide };
}

interface Span { start: number; end: number; text: string }

function sentenceSpans(text: string): Span[] {
    const spans: Span[] = [];
    const re = /[^.!?\n]+(?:[.!?]+["')\]]*|\n|$)/g;
    for (const m of text.matchAll(re)) {
        const raw = m[0];
        const lead = raw.length - raw.trimStart().length;
        const body = raw.trim();
        if (!body) continue;
        const start = (m.index ?? 0) + lead;
        spans.push({ start, end: start + body.length, text: body });
    }
    return spans;
}

/** The terms a card is "about": what it asks for, weighted over how it asks. */
export function cardTerms(front: string, back: string, format?: string | null): { answer: string[]; question: string[] } {
    const cloze = format === 'cloze' || hasCloze(front);
    const answerText = cloze ? (clozeAnswers(front) || toPlainText(back)) : toPlainText(back);
    const questionText = toPlainText(front);
    return { answer: keyTerms(answerText), question: keyTerms(questionText) };
}

export interface Excerpt {
    excerpt: string;
    start: number;
    end: number;
    /** Start of the best-matching sentence (where the card's fact is). */
    anchor: number;
    /** Relevance of that sentence (answer terms ×2, question terms ×1). */
    score: number;
}

function stripMarkers(s: string): string {
    return s.replace(ANY_MARKER, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

/**
 * Picks the ≤600-char window of `chunkText` that best covers the card's key
 * terms: the best-scoring sentence, grown with its neighbours while it fits.
 * Null when no sentence shares a single key term with the card.
 */
export function pickExcerpt(chunkText: string, front: string, back: string, format?: string | null, max = SOURCE_EXCERPT_MAX): Excerpt | null {
    // Marker lines ("--- File: a.pdf ---") are never part of an excerpt, and
    // an excerpt never crosses into another document.
    const markers = [...chunkText.matchAll(ANY_MARKER)].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
    const fileMarkers = [...chunkText.matchAll(FILE_MARKER)].map((m) => m.index ?? 0);
    const spans = sentenceSpans(chunkText).filter((sp) =>
        !markers.some((m) => sp.start < m.end && sp.end > m.start) && stripMarkers(sp.text).length > 0);
    if (spans.length === 0) return null;
    const fileBetween = (a: number, b: number) => fileMarkers.some((at) => at >= a && at < b);
    const { answer, question } = cardTerms(front, back, format);
    const answerStems = new Set(answer.map(stem));
    const questionStems = new Set(question.map(stem));
    if (answerStems.size + questionStems.size === 0) return null;

    const scores = spans.map((s) => {
        const seen = new Set(tokens(stripMarkers(s.text)).map(stem));
        let score = 0;
        for (const st of answerStems) if (seen.has(st)) score += 2;
        for (const st of questionStems) if (seen.has(st) && !answerStems.has(st)) score += 1;
        return score;
    });
    let best = 0;
    for (let i = 1; i < spans.length; i++) if (scores[i] > scores[best]) best = i;
    if (scores[best] === 0) return null;

    let lo = best;
    let hi = best;
    const width = () => spans[hi].end - spans[lo].start;
    // Grow toward the more relevant neighbour first; stop when neither fits.
    for (;;) {
        const canLo = lo > 0 && spans[hi].end - spans[lo - 1].start <= max
            && !fileBetween(spans[lo - 1].end, spans[lo].start);
        const canHi = hi < spans.length - 1 && spans[hi + 1].end - spans[lo].start <= max
            && !fileBetween(spans[hi].end, spans[hi + 1].start);
        if (!canLo && !canHi) break;
        if (canLo && (!canHi || scores[lo - 1] >= scores[hi + 1])) lo--;
        else hi++;
    }

    const start = spans[lo].start;
    let end = spans[hi].end;
    if (width() > max) {
        // One very long sentence: keep the first `max` chars, cut at a word.
        const cut = chunkText.slice(start, start + max);
        const lastSpace = cut.lastIndexOf(' ');
        end = start + (lastSpace > max * 0.6 ? lastSpace : max);
    }
    const excerpt = stripMarkers(chunkText.slice(start, end));
    if (!excerpt) return null;
    if (excerpt.length > max) {
        end = start + max;
        return { excerpt: excerpt.slice(0, max), start, end, anchor: spans[best].start, score: scores[best] };
    }
    return { excerpt, start, end, anchor: spans[best].start, score: scores[best] };
}

/**
 * Do the answer's key terms appear in the excerpt? Falls back to the
 * question's terms for answers with none of their own ("True", "5").
 */
export function isGrounded(front: string, back: string, excerpt: string | null | undefined, format?: string | null): boolean {
    if (!excerpt || !excerpt.trim()) return false;
    const { answer, question } = cardTerms(front, back, format);
    // A true/false "answer" is mostly the verdict; the claim is in the front.
    const terms = answer.length > 0 && format !== 'true-false'
        ? answer
        : [...new Set([...answer, ...question])];
    if (terms.length === 0) return true;
    return termCoverage(terms, stemSet(excerpt)) >= GROUNDING_MIN_COVERAGE;
}

export interface GeneratedWithChunk {
    front: string;
    back: string;
    format?: string | null;
    chunkId?: number;
}

/**
 * Source columns for one generated card. Cards whose chunk is unknown still
 * carry the document name, so the review screen can say "not found in source".
 */
export function buildCardSource(
    card: GeneratedWithChunk,
    chunksById: Map<number, SourceChunk>,
    starts: Map<number, ChunkStart>,
    fallbackDocName: string | null,
): CardSource {
    const own = card.chunkId != null ? chunksById.get(card.chunkId) : undefined;
    if (!own) {
        return { source_doc_name: fallbackDocName, source_ref: null, source_excerpt: null };
    }
    let chunk = own;
    let ex = pickExcerpt(own.text, card.front, card.back, card.format);
    if (!ex) {
        // The fact may sit just across a chunk boundary: take the best passage
        // anywhere in the material. The grounding check still judges it.
        for (const other of chunksById.values()) {
            if (other.id === own.id) continue;
            const cand = pickExcerpt(other.text, card.front, card.back, card.format);
            if (cand && (!ex || cand.score > ex.score)) { ex = cand; chunk = other; }
        }
    }
    const start = starts.get(chunk.id) ?? { docName: fallbackDocName, slide: null };
    const at = locateInChunk(chunk.text, ex?.anchor ?? 0, start);
    const ref: SourceRef = { chunk: chunk.id };
    if (ex) { ref.start = ex.start; ref.end = ex.end; }
    if (at.slide != null) ref.slide = at.slide;
    return {
        source_doc_name: at.docName ?? fallbackDocName,
        source_ref: JSON.stringify(ref),
        source_excerpt: ex?.excerpt ?? null,
    };
}

export function parseSourceRef(raw: string | null | undefined): SourceRef | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw) as unknown;
        if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
        const o = v as Record<string, unknown>;
        const out: SourceRef = {};
        for (const k of ['page', 'slide', 'chunk', 'start', 'end'] as const) {
            if (typeof o[k] === 'number' && Number.isFinite(o[k])) out[k] = o[k] as number;
        }
        return out;
    } catch {
        return null;
    }
}

export interface HighlightSegment {
    text: string;
    hit: boolean;
}

/** Splits `text` into runs, marking the words whose stem is one of `terms`. */
export function highlightSegments(text: string, terms: string[]): HighlightSegment[] {
    if (!text) return [];
    const wanted = new Set(terms.map(stem));
    const out: HighlightSegment[] = [];
    const push = (t: string, hit: boolean) => {
        if (!t) return;
        const last = out[out.length - 1];
        if (last && last.hit === hit) last.text += t;
        else out.push({ text: t, hit });
    };
    let i = 0;
    for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
        const at = m.index ?? 0;
        push(text.slice(i, at), false);
        push(m[0], wanted.size > 0 && wanted.has(stem(m[0].toLowerCase())));
        i = at + m[0].length;
    }
    push(text.slice(i), false);
    return out;
}
