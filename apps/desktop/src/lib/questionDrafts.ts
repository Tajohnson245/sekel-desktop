/**
 * Question bank (SEKEL-172) glue that is pure and shared by the generator,
 * the review and the block screen:
 *   • generated MCQs → question draft inserts with their source link;
 *   • miss → card: a Basic card draft from a missed question's key fact.
 *
 * Unit-tested in __tests__/questionDrafts.test.ts.
 */

import type { DraftCardInsert, Question, QuestionInsert } from '@sekel/db';
import type { GeneratedQuestion } from '../types/electron';
import { buildCardSource, type ChunkStart, type SourceChunk } from './sourceLink';

function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Draft inserts for a generation run. Each question's source excerpt is
 * picked from its chunk the same way cards' are (SEKEL-165), matching the
 * stem and the correct answer.
 */
export function generatedToInserts(
    generated: GeneratedQuestion[],
    chunksById: Map<number, SourceChunk>,
    starts: Map<number, ChunkStart>,
    fallbackDocName: string | null,
    examKey: string | null,
): QuestionInsert[] {
    return generated.map((g) => {
        const source = buildCardSource(
            { front: g.stem, back: g.choices[g.correct_index] ?? '', format: 'basic', chunkId: g.chunk_id ?? undefined },
            chunksById, starts, fallbackDocName,
        );
        return {
            stem: g.stem,
            choices: g.choices,
            correct_index: g.correct_index,
            explanation: g.explanation,
            rationales: g.rationales,
            difficulty: g.difficulty,
            concept: g.concept,
            exam_key: g.system ? examKey : null,
            system_key: g.system,
            status: 'draft',
            ...source,
        };
    });
}

/** First sentence of a text (or the whole, clipped). */
export function firstSentence(text: string | null | undefined, max = 220): string {
    const t = (text ?? '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    const m = /^(.+?[.!?。！？])(\s|$)/.exec(t);
    const s = m ? m[1] : t;
    return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * "Make this a card" from a missed question: the question side is the tested
 * concept (or the stem when there is none), the answer side the correct
 * option plus a one-line rationale. Lands in the curated drafts with the
 * question's source link.
 */
export function questionToCardDraft(q: Pick<Question, 'stem' | 'choices' | 'correct_index' | 'concept' | 'explanation' | 'rationales' | 'source_doc_name' | 'source_ref' | 'source_excerpt'>): DraftCardInsert {
    const concept = (q.concept ?? '').trim();
    const prompt = concept
        ? (/[?？]$/.test(concept) ? concept : `${concept}?`)
        : q.stem.trim();
    const answer = q.choices[q.correct_index] ?? '';
    // Rationales often open with a verdict ("Correct: …"); on a card that's noise.
    const verdict = /^\s*(correct|right|true|incorrect|wrong|richtig|correcto|correcte|正确|错误)\s*[:：.—–-]\s*/i;
    const why = firstSentence(q.rationales?.[q.correct_index]?.replace(verdict, '')) || firstSentence(q.explanation);
    return {
        front: `<p>${escapeHtml(prompt)}</p>`,
        back: `<p><strong>${escapeHtml(answer)}</strong></p>${why ? `<p>${escapeHtml(why)}</p>` : ''}`,
        format: 'basic',
        source: 'question-bank',
        source_doc_name: q.source_doc_name ?? null,
        source_ref: q.source_ref ?? null,
        source_excerpt: q.source_excerpt ?? null,
    };
}
