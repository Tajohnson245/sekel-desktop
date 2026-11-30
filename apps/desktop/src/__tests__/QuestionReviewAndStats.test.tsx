// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Question } from '@sekel/db';

// SEKEL-172: the curated review of AI-written question drafts (flags and the
// keyboard flow) and the question-bank card on Statistics.

const h = vi.hoisted(() => ({ summary: undefined as unknown, history: undefined as unknown }));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) => (o ? `${k}[${Object.entries(o).map(([n, v]) => `${n}=${String(v)}`).join(';')}]` : k),
    }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../hooks/useQuestions', () => ({
    useQuestionBankSummary: () => ({ data: h.summary }),
    useQuestionHistory: () => ({ data: h.history }),
}));
const { StubButton, StubSelect } = vi.hoisted(() => ({
    StubButton: ({ children, onClick, disabled, ...rest }: { children?: ReactNode; onClick?: () => void; disabled?: boolean; [k: string]: unknown }) => (
        <button type="button" onClick={onClick} disabled={disabled} data-testid={rest['data-testid'] as string | undefined}>{children}</button>
    ),
    StubSelect: () => null,
}));
vi.mock('../components/UI', () => ({ Button: StubButton, Select: StubSelect }));

import QuestionDraftReview from '../components/Questions/QuestionDraftReview';
import { QuestionBankStatsCard } from '../components/Statistics/QuestionBankStatsCard';

function draft(id: string, over: Partial<Question> = {}): Question {
    return {
        id, user_id: 'u', deck_id: null, status: 'draft', stem: `Which cells secrete hormone ${id}?`,
        choices: ['Alpha cells', 'Beta cells', 'Delta cells', 'PP cells'], correct_index: 1,
        explanation: 'e', rationales: ['a', 'b', 'c', 'd'], difficulty: 'easy', concept: null,
        exam_key: null, system_key: null, tags: [], flagged: false,
        source_doc_name: null, source_ref: null, source_excerpt: null,
        created_at: `2026-11-01T00:00:0${id.length}.000Z`, updated_at: 'x', ...over,
    };
}

afterEach(() => cleanup());

describe('QuestionDraftReview', () => {
    it('shows flags (flagged first) and accepts / rejects with A and X', async () => {
        const onAccept = vi.fn();
        const onReject = vi.fn();
        render(
            <QuestionDraftReview
                drafts={[
                    draft('a'),
                    draft('bb', { stem: 'Pick one', choices: ['x', 'y', 'All of the above', 'z'], correct_index: 0 }),
                ]}
                bankStems={[]}
                deckId="deck1"
                onDeckChange={vi.fn()}
                deckOptions={[{ value: 'deck1', label: 'Deck' }]}
                onAccept={onAccept}
                onReject={onReject}
            />,
        );
        const rows = screen.getAllByTestId('question-draft-row');
        expect(rows.map((r) => r.getAttribute('data-question-id'))).toEqual(['bb', 'a']);
        expect(screen.getByTestId('qflag-all_none_above')).toBeTruthy();
        await act(async () => { fireEvent.keyDown(document, { key: 'a' }); });
        expect(onAccept).toHaveBeenCalledWith(['bb']);
        await act(async () => { fireEvent.keyDown(document, { key: 'j' }); });
        await act(async () => { fireEvent.keyDown(document, { key: 'x' }); });
        expect(onReject).toHaveBeenCalledWith(['a']);
    });

    it('asks for a deck before accepting', async () => {
        const onNeedDeck = vi.fn();
        const onAccept = vi.fn();
        render(
            <QuestionDraftReview drafts={[draft('a')]} bankStems={[]} deckId="" onDeckChange={vi.fn()} deckOptions={[]}
                onAccept={onAccept} onReject={vi.fn()} onNeedDeck={onNeedDeck} />,
        );
        await act(async () => { fireEvent.keyDown(document, { key: 'a' }); });
        expect(onNeedDeck).toHaveBeenCalled();
        expect(onAccept).not.toHaveBeenCalled();
    });
});

describe('QuestionBankStatsCard', () => {
    const attempt = (correct: boolean, mode = 'tutor') => ({
        questionId: 'q', correct, mode, timeMs: 1000, createdAt: '2026-11-20T12:00:00.000Z',
        deckId: 'd', deckName: 'Deck', systemKey: 'endo', systemLabel: 'Endocrine',
    });

    it('stays hidden with no bank and no attempts', () => {
        h.summary = { active: 0, drafts: 0, seen: 0, flagged: 0, byDeck: [], bySystem: [] };
        h.history = [];
        const { container } = render(<QuestionBankStatsCard />);
        expect(container.innerHTML).toBe('');
    });

    it('shows accuracy, share seen, by-system and a target-framed readiness hint', () => {
        h.summary = { active: 50, drafts: 0, seen: 40, flagged: 0, byDeck: [], bySystem: [] };
        h.history = [...Array.from({ length: 39 }, () => attempt(true)), ...Array.from({ length: 11 }, () => attempt(false))];
        render(<QuestionBankStatsCard />);
        expect(screen.getByTestId('qstats-accuracy').textContent).toContain('78%');
        expect(screen.getByTestId('qstats-seen').textContent).toContain('80%');
        expect(screen.getByTestId('qstats-by-system').textContent).toContain('Endocrine');
        expect(screen.getByTestId('qstats-readiness').textContent).toBe('questions.readiness_below_target[accuracy=78;target=85;count=50]');
    });

    it('asks for more practice answers before judging readiness', () => {
        h.summary = { active: 5, drafts: 0, seen: 2, flagged: 0, byDeck: [], bySystem: [] };
        h.history = [attempt(true), attempt(false, 'pretest')];
        render(<QuestionBankStatsCard />);
        expect(screen.getByTestId('qstats-readiness').textContent).toBe('questions.readiness_not_enough[min=20;count=1]');
    });
});

describe('hidden review screens', () => {
    it('ignore keys while their page is hidden (the Generate page stays mounted)', async () => {
        const onAccept = vi.fn();
        render(
            <div style={{ display: 'none' }}>
                <QuestionDraftReview drafts={[draft('a')]} bankStems={[]} deckId="deck1" onDeckChange={vi.fn()} deckOptions={[]}
                    onAccept={onAccept} onReject={vi.fn()} />
            </div>,
        );
        await act(async () => { fireEvent.keyDown(document, { key: 'a' }); });
        expect(onAccept).not.toHaveBeenCalled();
    });
});
