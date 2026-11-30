// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('../hooks/useAI', () => ({
    useGenerateCards: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
const saveDraftsMutate = vi.fn(async (drafts: unknown[]) => drafts.map((_, i) => ({ id: `d${i}` })));
vi.mock('../hooks/useDrafts', () => ({
    useSaveDrafts: () => ({ isPending: false, mutateAsync: saveDraftsMutate }),
    useDrafts: () => ({ data: [], isFetching: false }),
}));
vi.mock('../components/Drafts/DraftReviewContainer', () => ({ default: () => null }));
vi.mock('../components/Questions/QuestionDraftReviewContainer', () => ({ default: () => null }));
vi.mock('../hooks/useQuestions', () => ({
    useQuestionDrafts: () => ({ data: [] }),
    useSaveQuestions: () => ({ mutateAsync: vi.fn(async () => []) }),
}));
vi.mock('../hooks/useDecks', () => ({ useDecks: () => ({ data: [] }) }));
vi.mock('../hooks/useExamProfile', () => ({ useExamProfile: () => ({ data: null }) }));
vi.mock('../components/Deck/DeckEditor', () => ({ default: () => null }));
const { StubButton } = vi.hoisted(() => ({
    StubButton: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
        <button type="button" onClick={onClick}>{children}</button>
    ),
}));
// The shared package's source isn't JSX-transformed for vitest.
vi.mock('@sekel/components', () => ({ Button: StubButton }));
vi.mock('../components/UI', () => ({
    Button: StubButton,
    Input: () => null,
    Select: () => null,
    ImageUpload: () => null,
    useToast: () => ({ showToast: vi.fn() }),
}));

import AICardGenerator from '../components/AIStudy/AICardGenerator';

const baseProps = {
    extractedText: 'Some document text',
    contextSummary: 'Summary',
    userId: 'user-1',
    onComplete: () => {},
};

let resolveGeneration: (value: { cards: unknown[]; stats: null }) => void;
const notifyShow = vi.fn();

beforeEach(() => {
    notifyShow.mockClear();
    (window as unknown as { electronAPI: unknown }).electronAPI = {
        generateCardsFromContext: vi.fn(() => new Promise((resolve) => { resolveGeneration = resolve; })),
        onAIProgress: () => () => {},
        notify: { show: notifyShow },
    };
});
afterEach(cleanup);

describe('AICardGenerator first frame', () => {
    // Server rendering runs no effects, so this is exactly the first frame the
    // user sees before the autoStart effect fires.
    it('is the loading screen when generation auto-starts (no flash of the settings view)', () => {
        const html = renderToStaticMarkup(<AICardGenerator {...baseProps} autoStart />);
        expect(html).toContain('ai.auto_generating_title');
        expect(html).toContain('card-shuffle--large');
        expect(html).not.toContain('ai.show_settings');
        expect(html).not.toContain('ai.hide_settings');
    });

    it('is the settings view when not auto-starting', () => {
        const html = renderToStaticMarkup(<AICardGenerator {...baseProps} />);
        expect(html).toContain('ai.hide_settings');
        expect(html).not.toContain('ai.auto_generating_title');
    });

    it('is the settings view when auto-start has nothing to generate from', () => {
        const html = renderToStaticMarkup(<AICardGenerator {...baseProps} extractedText="" autoStart />);
        expect(html).not.toContain('ai.auto_generating_title');
    });
});

describe('AICardGenerator cancel', () => {
    it('calls onCancel and discards the in-flight result', async () => {
        saveDraftsMutate.mockClear();
        const onCancel = vi.fn();
        render(<AICardGenerator {...baseProps} autoStart onCancel={onCancel} loadingNote="Skipped 1 file" />);
        expect(screen.getByText('Skipped 1 file')).toBeTruthy();

        fireEvent.click(screen.getByText('ai.cancel_pipeline'));
        expect(onCancel).toHaveBeenCalledTimes(1);

        await act(async () => {
            resolveGeneration({ cards: [{ front: 'Q', back: 'A' }], stats: null });
        });
        expect(notifyShow).not.toHaveBeenCalled();
        expect(saveDraftsMutate).not.toHaveBeenCalled();
    });

    it('still notifies when the run is not cancelled', async () => {
        render(<AICardGenerator {...baseProps} autoStart onCancel={() => {}} />);
        await act(async () => {
            resolveGeneration({ cards: [{ front: 'Q', back: 'A' }], stats: null });
        });
        expect(notifyShow).toHaveBeenCalledTimes(1);
    });
});

describe('AICardGenerator saves the run as source-linked drafts (SEKEL-165)', () => {
    it('stores format, document name, chunk locator and excerpt on each draft', async () => {
        saveDraftsMutate.mockClear();
        const chunks = [{ id: 7, text: 'Insulin is secreted by pancreatic beta cells. Glucagon is secreted by alpha cells.' }];
        render(
            <AICardGenerator
                {...baseProps}
                autoStart
                contextChunks={chunks}
                sourceChunks={chunks}
                sourceDocNames={['endocrine.md']}
            />,
        );
        await act(async () => {
            resolveGeneration({
                cards: [
                    { front: 'Which cells secrete insulin?', back: 'Pancreatic beta cells', format: 'basic', chunkId: 7 },
                    { front: 'Empty', back: '   ', format: 'basic', chunkId: 7 },
                ],
                stats: null,
            });
        });
        expect(saveDraftsMutate).toHaveBeenCalledTimes(1);
        const [drafts] = saveDraftsMutate.mock.calls[0] as unknown as [Array<Record<string, unknown>>];
        expect(drafts).toHaveLength(1); // the blank-answer card is dropped
        expect(drafts[0]).toMatchObject({
            front: 'Which cells secrete insulin?',
            format: 'basic',
            source_doc_name: 'endocrine.md',
        });
        expect(JSON.parse(String(drafts[0].source_ref))).toMatchObject({ chunk: 7, start: 0 });
        expect(String(drafts[0].source_excerpt)).toContain('pancreatic beta cells');
    });

    it('defaults to a small batch of 20 cards', () => {
        render(<AICardGenerator {...baseProps} estimatedCardCount={300} defaultFormats={['basic']} />);
        fireEvent.click(screen.getByText('ai.generate_button'));
        const call = (window as unknown as { electronAPI: { generateCardsFromContext: { mock: { calls: unknown[][] } } } })
            .electronAPI.generateCardsFromContext.mock.calls[0];
        expect(call[2]).toBe(20);
    });
});

describe('AICardGenerator questions only (SEKEL-172)', () => {
    it('writes questions and no cards when only "Questions (MCQ)" was picked', async () => {
        const generate = vi.fn(async () => ({ ok: true, questions: [], dropped: 0 }));
        (window as unknown as { electronAPI: Record<string, unknown> }).electronAPI.questions = { generate };
        render(
            <AICardGenerator
                {...baseProps}
                autoStart
                defaultFormats={[]}
                defaultIncludeQuestions
                initialQuestionCount={5}
                contextChunks={[{ id: 1, text: 'Insulin is secreted by beta cells.' }]}
            />,
        );
        await act(async () => { await Promise.resolve(); });
        expect(generate).toHaveBeenCalledWith(expect.objectContaining({ count: 5, chunks: [{ id: 1, text: 'Insulin is secreted by beta cells.' }] }));
        const cards = (window as unknown as { electronAPI: { generateCardsFromContext: { mock: { calls: unknown[] } } } }).electronAPI.generateCardsFromContext;
        expect(cards.mock.calls).toHaveLength(0);
    });
});
