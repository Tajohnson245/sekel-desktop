/**
 * "Why?" after a miss (SEKEL-171) — pure helpers for the study screen.
 *
 * Help comes only after the learner has tried (graded Again), in steps they
 * ask for: a one-line hint, then the explanation, then the card's own source
 * passage. Every AI answer carries a label saying where it came from.
 */

import { clozeAnswers, hasCloze, toPlainText } from './textTerms';
import type { CardExplanation, ExplainErrorCode } from '../types/electron';

/** Longest question / answer text sent (the server refuses more). */
export const EXPLAIN_TEXT_MAX = 2_000;

const CLOZE_RE = /\{\{c\d+::(.*?)(?:::[^}]*)?\}\}/g;
// Anki back templates usually repeat the front above <hr id=answer>.
const ANSWER_HR = /<hr[^>]*\bid\s*=\s*["']?answer["']?[^>]*>/i;

/**
 * The question and answer as plain text, from the card's rendered front and
 * back HTML: cloze deletions become "[…]" in the question and are the
 * answer; a back that repeats the front keeps only what comes after it.
 */
export function explainTextFor(frontHtml: string, backHtml: string): { question: string; answer: string } {
    if (hasCloze(frontHtml)) {
        const question = toPlainText(frontHtml.replace(CLOZE_RE, '[…]'));
        const extra = hasCloze(backHtml) ? '' : toPlainText(backHtml.split(ANSWER_HR).pop() ?? '');
        const answer = [clozeAnswers(frontHtml), extra && extra !== toPlainText(frontHtml) ? extra : '']
            .filter(Boolean).join('\n');
        return { question: question.slice(0, EXPLAIN_TEXT_MAX), answer: toPlainText(answer).slice(0, EXPLAIN_TEXT_MAX) };
    }
    const question = toPlainText(frontHtml);
    const parts = backHtml.split(ANSWER_HR);
    let answer = toPlainText(parts[parts.length - 1]);
    // {{FrontSide}} without the <hr>: drop the repeated question.
    if (question && answer.startsWith(question) && answer.length > question.length) {
        answer = answer.slice(question.length).trim();
    }
    return { question: question.slice(0, EXPLAIN_TEXT_MAX), answer: answer.slice(0, EXPLAIN_TEXT_MAX) };
}

/** Where the explanation's content comes from — drives the label above it. */
export type ExplanationProvenance = 'grounded' | 'not_covered' | 'general';

export function explanationProvenance(result: Pick<CardExplanation, 'grounded' | 'has_source'>): ExplanationProvenance {
    if (!result.has_source) return 'general';
    return result.grounded ? 'grounded' : 'not_covered';
}

/** i18n key (under `explain.`) for each provenance label. */
export const PROVENANCE_LABEL_KEY: Record<ExplanationProvenance, string> = {
    grounded: 'explain.label_grounded',
    not_covered: 'explain.label_not_covered',
    general: 'explain.label_general',
};

/** i18n key (under `explain.`) for each failure. */
export const EXPLAIN_ERROR_KEY: Record<ExplainErrorCode, string> = {
    offline: 'explain.error_offline',
    sign_in: 'explain.error_sign_in',
    daily_limit: 'explain.error_daily_limit',
    needs_update: 'explain.error_needs_update',
    unavailable: 'explain.error_unavailable',
    no_text: 'explain.error_no_text',
    error: 'explain.error_generic',
};

/** Failures worth a "Try again" button (the rest won't change on retry). */
export function isRetryableExplainError(code: ExplainErrorCode): boolean {
    return code === 'offline' || code === 'error';
}

/** 1 hint · 2 explanation · 3 source. The source step exists only when the card has one. */
export type ExplainStep = 1 | 2 | 3;

export function maxExplainStep(hasSource: boolean): ExplainStep {
    return hasSource ? 3 : 2;
}

/** Y / "Next step": open at the hint, then one step further each press, stopping at the last. */
export function nextExplainStep(current: ExplainStep | 0, hasSource: boolean): ExplainStep {
    const max = maxExplainStep(hasSource);
    return Math.min(max, current + 1) as ExplainStep;
}
