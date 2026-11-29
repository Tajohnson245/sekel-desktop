import { describe, it, expect } from 'vitest';
import {
    EXPLAIN_ERROR_KEY, PROVENANCE_LABEL_KEY, explainTextFor, explanationProvenance, isRetryableExplainError,
    maxExplainStep, nextExplainStep,
} from '../lib/explainCard';
import en from '../locales/en/translation.json';

// SEKEL-171: what "Why?" sends, how its answer is labelled, and the steps.

describe('explainTextFor', () => {
    it('basic card: front is the question, back the answer', () => {
        expect(explainTextFor('<b>Capital</b> of France?', '<div>Paris</div>')).toEqual({ question: 'Capital of France?', answer: 'Paris' });
    });

    it('drops the repeated front of an Anki back template', () => {
        expect(explainTextFor('Capital of France?', 'Capital of France?<hr id=answer>Paris'))
            .toEqual({ question: 'Capital of France?', answer: 'Paris' });
        expect(explainTextFor('Capital of France?', 'Capital of France? Paris'))
            .toEqual({ question: 'Capital of France?', answer: 'Paris' });
    });

    it('cloze card: deletions are blanks in the question and are the answer', () => {
        expect(explainTextFor('Insulin is made by {{c1::beta cells}} in the {{c2::pancreas}}.', ''))
            .toEqual({ question: 'Insulin is made by […] in the […].', answer: 'beta cells pancreas' });
    });

    it('caps very long text', () => {
        const out = explainTextFor('q'.repeat(5000), 'a'.repeat(5000));
        expect(out.question.length).toBe(2000);
        expect(out.answer.length).toBe(2000);
    });
});

describe('provenance labels', () => {
    it('labels by whether a source was sent and whether it supports the answer', () => {
        expect(explanationProvenance({ has_source: true, grounded: true })).toBe('grounded');
        expect(explanationProvenance({ has_source: true, grounded: false })).toBe('not_covered');
        expect(explanationProvenance({ has_source: false, grounded: false })).toBe('general');
        // Defensive: grounded without a source is still "general".
        expect(explanationProvenance({ has_source: false, grounded: true })).toBe('general');
    });

    it('says clearly where the text comes from', () => {
        const explain = (en as { explain: Record<string, string> }).explain;
        const label = (k: string) => explain[k.replace('explain.', '')];
        expect(label(PROVENANCE_LABEL_KEY.not_covered)).toBe("Not covered in your source — here's general background:");
        expect(label(PROVENANCE_LABEL_KEY.general)).toBe('General explanation — not from your materials');
        expect(label(PROVENANCE_LABEL_KEY.grounded)).toContain('{{doc}}');
        for (const key of Object.values(EXPLAIN_ERROR_KEY)) expect(label(key), key).toBeTruthy();
    });

    it('offers a retry only where retrying can help', () => {
        expect(isRetryableExplainError('offline')).toBe(true);
        expect(isRetryableExplainError('error')).toBe(true);
        expect(isRetryableExplainError('daily_limit')).toBe(false);
        expect(isRetryableExplainError('needs_update')).toBe(false);
    });
});

describe('graduated steps', () => {
    it('opens at the hint and walks one step per press, ending at the source when there is one', () => {
        expect(nextExplainStep(0, true)).toBe(1);
        expect(nextExplainStep(1, true)).toBe(2);
        expect(nextExplainStep(2, true)).toBe(3);
        expect(nextExplainStep(3, true)).toBe(3);
    });

    it('stops at the explanation when the card has no source', () => {
        expect(maxExplainStep(false)).toBe(2);
        expect(nextExplainStep(2, false)).toBe(2);
    });
});
