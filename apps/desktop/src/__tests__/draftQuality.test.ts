import { describe, it, expect } from 'vitest';
import {
    assessDrafts, isListAnswer, isLongAnswer, leaksAnswer, listItems, notInSource,
    sortFlaggedFirst, splitListIntoCloze, answerHighlightTerms, type DraftLike,
} from '../lib/draftQuality';
import { jaccard, toPlainText, trigrams } from '../lib/textTerms';

// SEKEL-165: cheap, explainable quality flags that sort the drafts review.

let n = 0;
const draft = (front: string, back: string, extra: Partial<DraftLike> = {}): DraftLike => ({ id: `d${++n}`, front, back, ...extra });
const kinds = (flags: Map<string, { kind: string }[]>, d: DraftLike) => (flags.get(d.id) ?? []).map((f) => f.kind);

describe('long answers', () => {
    it('flags answers over 20 words, not 20 or fewer', () => {
        const words = (k: number) => Array.from({ length: k }, (_, i) => `word${i}`).join(' ');
        expect(isLongAnswer(draft('Q?', words(21)))).toBe(true);
        expect(isLongAnswer(draft('Q?', words(20)))).toBe(false);
    });

    it('counts words in the rendered text, not the HTML', () => {
        expect(isLongAnswer(draft('Q?', '<p><strong>Beta</strong> cells</p>'))).toBe(false);
    });

    it('skips formats whose answers are structured by design', () => {
        const long = Array.from({ length: 30 }, () => 'reason').join(' ');
        expect(isLongAnswer(draft('Q?', long, { format: 'multiple-choice' }))).toBe(false);
        expect(isLongAnswer(draft('Statement', `True. ${long}`, { format: 'true-false' }))).toBe(false);
    });
});

describe('list answers', () => {
    it('finds HTML lists, bullet lines and inline enumerations', () => {
        expect(listItems('<ul><li>Fever</li><li>Rash</li><li>Arthralgia</li></ul>')).toEqual(['Fever', 'Rash', 'Arthralgia']);
        expect(listItems('- Fever\n- Rash\n- Arthralgia')).toEqual(['Fever', 'Rash', 'Arthralgia']);
        expect(listItems('1) Fever<br>2) Rash<br>3) Arthralgia')).toEqual(['Fever', 'Rash', 'Arthralgia']);
        expect(listItems('Three signs: fever, rash and arthralgia.')).toEqual(['fever', 'rash', 'arthralgia']);
    });

    it('does not mistake prose or two items for a list', () => {
        expect(listItems('Fever and rash')).toEqual([]);
        expect(listItems('Insulin lowers glucose, which reduces osmotic diuresis. It also promotes lipogenesis, glycogen synthesis and protein synthesis in the liver.')).toEqual([]);
        expect(listItems('It inhibits the enzyme, slowly, over many hours of continuous exposure in the gut')).toEqual([]);
    });

    it('flags list answers but not cloze cards', () => {
        expect(isListAnswer(draft('Signs of rheumatic fever?', 'Carditis, polyarthritis, chorea'))).toBe(true);
        expect(isListAnswer(draft('{{c1::Carditis}}, polyarthritis, chorea', 'Carditis', { format: 'cloze' }))).toBe(false);
    });
});

describe('answer leaks', () => {
    it('flags a question that contains its answer', () => {
        expect(leaksAnswer(draft('Which hormone does insulin oppose — is it insulin or glucagon?', 'Glucagon'))).toBe(true);
        expect(leaksAnswer(draft('What does the pancreas secrete to lower glucose (insulin)?', 'Insulin'))).toBe(true);
    });

    it('does not flag a fair question', () => {
        expect(leaksAnswer(draft('Which hormone lowers blood glucose?', 'Insulin'))).toBe(false);
    });

    it('looks at the visible cloze text, not the hidden deletion', () => {
        expect(leaksAnswer(draft('{{c1::Insulin}} is secreted by beta cells', 'Insulin', { format: 'cloze' }))).toBe(false);
        expect(leaksAnswer(draft('{{c1::Insulin}} (insulin) is secreted by beta cells', 'Insulin', { format: 'cloze' }))).toBe(true);
    });

    it('never flags multiple choice (the options are in the stem)', () => {
        expect(leaksAnswer(draft('Lowers glucose? A) Insulin B) Glucagon', 'Insulin', { format: 'multiple-choice' }))).toBe(false);
    });
});

describe('near-duplicates', () => {
    it('uses normalized trigram Jaccard', () => {
        expect(jaccard(trigrams('What lowers blood glucose?'), trigrams('what LOWERS blood-glucose'))).toBeGreaterThanOrEqual(0.8);
        expect(jaccard(trigrams('What lowers blood glucose?'), trigrams('What raises blood pressure?'))).toBeLessThan(0.8);
    });

    it('flags a later draft that repeats an earlier one, and one already in the deck', () => {
        const a = draft('Which hormone lowers blood glucose?', 'Insulin');
        const b = draft('Which hormone lowers the blood glucose?', 'Insulin');
        const c = draft('What is the mechanism of metformin?', 'Decreases hepatic gluconeogenesis');
        const flags = assessDrafts([a, b, c], ['<p>What is the mechanism of metformin?</p>']);
        expect(kinds(flags, a)).not.toContain('duplicate');
        expect(flags.get(b.id)).toContainEqual({ kind: 'duplicate', against: 'draft' });
        expect(flags.get(c.id)).toContainEqual({ kind: 'duplicate', against: 'deck' });
    });
});

describe('not found in source', () => {
    const excerpt = 'Insulin is secreted by the beta cells of the pancreatic islets in response to rising glucose.';

    it('only applies to drafts generated from a document', () => {
        expect(notInSource(draft('Q?', 'Insulin'))).toBe(false);
    });

    it('passes when the answer terms are in the excerpt and fails when they are not', () => {
        expect(notInSource(draft('Which cells secrete insulin?', 'Beta cells of the pancreatic islets', { source_doc_name: 'endo.md', source_excerpt: excerpt }))).toBe(false);
        expect(notInSource(draft('What does insulin inhibit?', 'Hormone-sensitive lipase', { source_doc_name: 'endo.md', source_excerpt: excerpt }))).toBe(true);
        expect(notInSource(draft('Which cells secrete insulin?', 'Beta cells', { source_doc_name: 'endo.md', source_excerpt: null }))).toBe(true);
    });
});

describe('sorting and the full assessment', () => {
    it('lists flagged drafts first, keeping order within each group', () => {
        const ok1 = draft('Which hormone lowers blood glucose?', 'Insulin');
        const bad = draft('Signs of rheumatic fever?', 'Carditis, polyarthritis, chorea');
        const ok2 = draft('Drug of choice for absence seizures?', 'Ethosuximide');
        const flags = assessDrafts([ok1, bad, ok2]);
        expect(sortFlaggedFirst([ok1, bad, ok2], flags).map((d) => d.id)).toEqual([bad.id, ok1.id, ok2.id]);
    });

    it('reports a list once (not also as a long answer)', () => {
        const d = draft('Signs?', '<ul><li>one two three four five six seven</li><li>eight nine ten eleven twelve</li><li>thirteen fourteen fifteen sixteen seventeen</li></ul>');
        const k = kinds(assessDrafts([d]), d);
        expect(k).toContain('list');
        expect(k).not.toContain('long_answer');
    });
});

describe('split into cloze', () => {
    it('makes one overlapping-cloze card per list item', () => {
        const parts = splitListIntoCloze(draft('Major Jones criteria?', 'Carditis, polyarthritis and chorea'));
        expect(parts).toHaveLength(3);
        expect(parts.every((p) => p.format === 'cloze')).toBe(true);
        expect(parts[1].front).toBe('Major Jones criteria?<ul><li>Carditis</li><li>{{c1::polyarthritis}}</li><li>chorea</li></ul>');
        expect(parts[1].back).toBe('polyarthritis');
        expect(toPlainText(parts[0].front)).toContain('Carditis');
    });

    it('escapes HTML in items and returns [] for non-lists', () => {
        expect(splitListIntoCloze(draft('Q?', '<ul><li>a &lt; b</li><li>c</li><li>d</li></ul>'))[0].front).toContain('{{c1::a &lt; b}}');
        expect(splitListIntoCloze(draft('Q?', 'Insulin'))).toEqual([]);
    });
});

describe('highlight terms', () => {
    it('are the answer key terms not already asked (the deletion for cloze)', () => {
        expect(answerHighlightTerms(draft('Which cells secrete insulin?', 'Pancreatic beta cells'))).toEqual(['pancreatic', 'beta']); // 'cells' is already in the question
        expect(answerHighlightTerms(draft('{{c1::Insulin}} lowers glucose', 'Insulin', { format: 'cloze' }))).toEqual(['insulin']);
    });
});

describe('regressions from the real-generation proof', () => {
    it('does not treat glucose as giving away glucokinase', () => {
        expect(leaksAnswer(draft('Which enzyme phosphorylates glucose in the beta cell?', 'Glucokinase'))).toBe(false);
    });

    it('does not call the cards of a split list duplicates of each other', () => {
        const parts = splitListIntoCloze(draft('Islet cell types?', 'Beta cells, alpha cells and delta cells'))
            .map((p, i) => draft(p.front, p.back, { id: `s${i}`, format: 'cloze' }));
        const flags = assessDrafts(parts);
        for (const p of parts) expect(kinds(flags, p)).not.toContain('duplicate');
        // ...but the same cloze twice still is one.
        const twice = [parts[0], { ...parts[0], id: 'again' }];
        expect(kinds(assessDrafts(twice), twice[1])).toContain('duplicate');
    });

    it('highlights what the answer adds beyond the question', () => {
        expect(answerHighlightTerms(draft('How does insulin increase glucose uptake into muscle?', 'Insulin moves GLUT4 transporters to the membrane')))
            .toEqual(['moves', 'glut4', 'transporters', 'membrane']);
    });
});
