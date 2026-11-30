import { describe, it, expect } from 'vitest';
import {
    buildCardSource, chunkStarts, highlightSegments, isGrounded, locateInChunk, parseSourceRef, substantiveWordCount,
    pickExcerpt, SOURCE_EXCERPT_MAX,
} from '../lib/sourceLink';

// SEKEL-165: each AI card remembers the source span it came from.

const CHUNK = [
    'The pancreas has exocrine and endocrine parts.',
    'Insulin is secreted by beta cells in the islets of Langerhans when blood glucose rises.',
    'Glucagon is secreted by alpha cells and raises blood glucose during fasting.',
    'Somatostatin from delta cells inhibits both.',
].join(' ');

describe('pickExcerpt', () => {
    it('centres on the sentence that best matches the answer and returns its offsets', () => {
        const ex = pickExcerpt(CHUNK, 'Which cells secrete glucagon?', 'Alpha cells', 'basic', 90)!;
        expect(ex.excerpt).toContain('Glucagon is secreted by alpha cells');
        expect(CHUNK.slice(ex.start, ex.end)).toContain('alpha cells');
        expect(ex.end - ex.start).toBeLessThanOrEqual(90);
    });

    it('grows with neighbours up to the limit', () => {
        const ex = pickExcerpt(CHUNK, 'Which cells secrete glucagon?', 'Alpha cells')!;
        expect(ex.excerpt.length).toBeLessThanOrEqual(SOURCE_EXCERPT_MAX);
        expect(ex.excerpt).toContain('Insulin is secreted');
        expect(ex.excerpt).toContain('Somatostatin');
    });

    it('caps a single very long sentence at 600 chars', () => {
        const long = `Insulin ${'acts on many tissues and '.repeat(60)}ends here.`;
        const ex = pickExcerpt(long, 'What does insulin do?', 'Acts on many tissues')!;
        expect(ex.excerpt.length).toBeLessThanOrEqual(SOURCE_EXCERPT_MAX);
    });

    it('uses the cloze deletion as the answer', () => {
        const ex = pickExcerpt(CHUNK, '{{c1::Somatostatin}} inhibits insulin and glucagon', 'Somatostatin', 'cloze', 60)!;
        expect(ex.excerpt).toContain('Somatostatin');
    });

    it('returns null when nothing in the chunk matches', () => {
        expect(pickExcerpt(CHUNK, 'What is the capital of France?', 'Paris')).toBeNull();
    });

    it('drops the document markers from the excerpt', () => {
        const text = '--- File: endo.md ---\n\nInsulin is secreted by beta cells.';
        const ex = pickExcerpt(text, 'Which cells secrete insulin?', 'Beta cells')!;
        expect(ex.excerpt).toBe('Insulin is secreted by beta cells.');
    });
});

describe('isGrounded', () => {
    const excerpt = 'Insulin is secreted by beta cells in the islets of Langerhans when blood glucose rises.';

    it('is true when most answer key terms are in the excerpt', () => {
        expect(isGrounded('Where is insulin made?', 'Beta cells of the islets of Langerhans', excerpt)).toBe(true);
    });

    it('is false for an answer the excerpt does not support', () => {
        expect(isGrounded('What does insulin inhibit?', 'Hormone-sensitive lipase and ketogenesis', excerpt)).toBe(false);
        expect(isGrounded('Which cells secrete insulin?', 'Beta cells', '')).toBe(false);
    });

    it('matches simple word-form variants', () => {
        expect(isGrounded('What happens to insulin when glucose increases?', 'Secretion rises', excerpt)).toBe(true);
    });

    it('checks the claim of a true/false card, not just the verdict', () => {
        expect(isGrounded('Insulin is secreted by beta cells.', 'True', excerpt, 'true-false')).toBe(true);
        expect(isGrounded('Thyroxine is made by parafollicular cells.', 'False', excerpt, 'true-false')).toBe(false);
    });
});

describe('document and slide attribution', () => {
    const chunks = [
        { id: 1, text: '--- File: a.pdf ---\n\nCardiology basics. Heart failure.' },
        { id: 2, text: 'More on heart failure and diuretics.' },
        { id: 3, text: 'Tail of a.\n\n--- File: deck.pptx ---\n\n--- Slide ppt/slides/slide1.xml ---\nIntro\n--- Slide ppt/slides/slide2.xml ---\nLoop diuretics act on the thick ascending limb.' },
        { id: 4, text: 'Thiazides act on the distal tubule.' },
    ];

    it('tracks which document (and slide) each chunk starts in', () => {
        const starts = chunkStarts(chunks);
        expect(starts.get(1)).toEqual({ docName: 'a.pdf', slide: null });
        expect(starts.get(2)).toEqual({ docName: 'a.pdf', slide: null });
        expect(starts.get(3)).toEqual({ docName: 'a.pdf', slide: null });
        expect(starts.get(4)).toEqual({ docName: 'deck.pptx', slide: 2 });
    });

    it('resolves the document and slide at an offset inside a chunk', () => {
        const text = chunks[2].text;
        const start = chunkStarts(chunks).get(3)!;
        expect(locateInChunk(text, 0, start)).toEqual({ docName: 'a.pdf', slide: null });
        expect(locateInChunk(text, text.indexOf('Loop'), start)).toEqual({ docName: 'deck.pptx', slide: 2 });
    });

    it('builds the stored source columns for a card', () => {
        const byId = new Map(chunks.map((c) => [c.id, c]));
        const src = buildCardSource(
            { front: 'Where do loop diuretics act?', back: 'Thick ascending limb', format: 'basic', chunkId: 3 },
            byId, chunkStarts(chunks), 'a.pdf, deck.pptx',
        );
        expect(src.source_doc_name).toBe('deck.pptx');
        expect(src.source_excerpt).toContain('thick ascending limb');
        expect(src.source_excerpt).not.toContain('Tail of a'); // never crosses into another document
        expect(src.source_excerpt).not.toContain('---');
        expect(parseSourceRef(src.source_ref)).toMatchObject({ chunk: 3, slide: 2 });
    });

    it('keeps the document name when the chunk is unknown', () => {
        const src = buildCardSource({ front: 'Q', back: 'A' }, new Map(), new Map(), 'notes.md');
        expect(src).toEqual({ source_doc_name: 'notes.md', source_ref: null, source_excerpt: null });
    });

    it('uses the single uploaded file name when there are no markers', () => {
        expect(chunkStarts([{ id: 9, text: 'plain' }], 'notes.md').get(9)).toEqual({ docName: 'notes.md', slide: null });
    });
});

describe('parseSourceRef / highlightSegments', () => {
    it('parses only known numeric fields', () => {
        expect(parseSourceRef('{"chunk":2,"start":10,"end":40,"page":"x","evil":1}')).toEqual({ chunk: 2, start: 10, end: 40 });
        expect(parseSourceRef('not json')).toBeNull();
        expect(parseSourceRef(null)).toBeNull();
    });

    it('marks words whose stem matches a term, keeping all text', () => {
        const segs = highlightSegments('Insulin secretion rises.', ['secreted', 'insulin']);
        expect(segs.map((s) => s.text).join('')).toBe('Insulin secretion rises.');
        expect(segs.filter((s) => s.hit).map((s) => s.text)).toEqual(['Insulin', 'secretion']);
    });
});

describe('substantiveWordCount (marker-only chunks are skipped for generation)', () => {
    it('ignores file and slide markers', () => {
        expect(substantiveWordCount('--- File: endocrine-pancreas.md ---\n\n')).toBe(0);
        expect(substantiveWordCount('--- Slide ppt/slides/slide3.xml ---\nLoop diuretics')).toBe(2);
    });
});

describe('excerpt fallback across chunks', () => {
    it('finds the passage in another chunk when the card\'s own chunk has none', () => {
        const chunks = [
            { id: 1, text: '--- File: endo.md ---' },
            { id: 2, text: 'Glucagon is secreted by alpha cells and stimulates glycogenolysis.' },
        ];
        const src = buildCardSource(
            { front: 'What does glucagon stimulate?', back: 'Glycogenolysis', chunkId: 1 },
            new Map(chunks.map((c) => [c.id, c])), chunkStarts(chunks), 'endo.md',
        );
        expect(src.source_excerpt).toContain('glycogenolysis');
        expect(parseSourceRef(src.source_ref)).toMatchObject({ chunk: 2 });
        expect(src.source_doc_name).toBe('endo.md');
    });
});
