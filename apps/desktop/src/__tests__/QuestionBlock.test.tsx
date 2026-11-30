// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Question } from '@sekel/db';

// SEKEL-172: the question block's keyboard flow in each mode, and miss → card.

const h = vi.hoisted(() => ({
    saveDrafts: vi.fn(async () => []),
    related: vi.fn(),
    triage: vi.fn(async () => 1),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) => (o ? `${k}[${Object.entries(o).map(([n, v]) => `${n}=${String(v)}`).join(';')}]` : k),
    }),
}));
vi.mock('../stores/authStore', () => ({ useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u' } }) }));
vi.mock('../hooks/useQuestions', () => ({ useRecordAttempts: () => ({ mutate: vi.fn() }) }));
vi.mock('../hooks/useDrafts', () => ({ useSaveDrafts: () => ({ mutateAsync: h.saveDrafts, isPending: false }) }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
const { StubButton } = vi.hoisted(() => ({
    StubButton: ({ children, onClick, disabled, ...rest }: { children?: ReactNode; onClick?: () => void; disabled?: boolean; [k: string]: unknown }) => (
        <button type="button" onClick={onClick} disabled={disabled} data-testid={rest['data-testid'] as string | undefined}>{children}</button>
    ),
}));
vi.mock('../components/UI', () => ({ Button: StubButton, useToast: () => ({ showToast: vi.fn() }) }));

import QuestionBlock from '../components/Questions/QuestionBlock';

function question(id: string, over: Partial<Question> = {}): Question {
    return {
        id, user_id: 'u', deck_id: 'd1', status: 'active', stem: `Stem ${id}?`,
        choices: ['Alpha cells', 'Beta cells', 'Delta cells', 'PP cells'], correct_index: 1,
        explanation: `Explanation ${id}.`, rationales: ['Ra', 'Rb', 'Rc', 'Rd'], difficulty: 'medium', concept: 'Insulin cells',
        exam_key: null, system_key: null, tags: [], flagged: false,
        source_doc_name: 'endo.md', source_ref: null, source_excerpt: 'Insulin is secreted by beta cells.',
        created_at: 'x', updated_at: 'x', ...over,
    };
}

const key = (k: string) => act(() => { fireEvent.keyDown(document, { key: k }); });
let clock = 0;
const onAttempts = vi.fn();

function renderBlock(mode: 'tutor' | 'exam' | 'pretest', secondsPerQuestion?: number) {
    return render(
        <QuestionBlock
            questions={[question('q1'), question('q2')]}
            mode={mode}
            blockId="b1"
            secondsPerQuestion={secondsPerQuestion}
            deckName={() => 'Deck'}
            systemLabel={(k) => k}
            onExit={vi.fn()}
            now={() => clock}
            onAttempts={onAttempts}
        />,
    );
}

beforeEach(() => {
    clock = 0;
    onAttempts.mockClear();
    h.saveDrafts.mockClear();
    h.related.mockReset();
    h.triage.mockClear();
    (window as unknown as { electronAPI: unknown }).electronAPI = {
        questions: { findRelatedCards: h.related, setFlag: vi.fn(async () => true) },
        db: { updateCardTriage: h.triage },
    };
});
afterEach(() => cleanup());

describe('QuestionBlock — tutor', () => {
    it('picks with A–E / 1–5, submits with Enter, shows explanation and per-option rationale, then N moves on', async () => {
        renderBlock('tutor');
        expect(screen.getByTestId('question-stem').textContent).toBe('Stem q1?');
        key('a');
        expect(screen.getByTestId('choice-0').getAttribute('aria-checked')).toBe('true');
        key('3');
        expect(screen.getByTestId('choice-2').getAttribute('aria-checked')).toBe('true');
        expect(screen.queryByTestId('question-feedback')).toBeNull();
        clock = 4000;
        key('Enter');
        expect(screen.getByTestId('question-feedback').textContent).toContain('questions.incorrect[letter=B]');
        expect(screen.getByTestId('question-explanation').textContent).toBe('Explanation q1.');
        expect(screen.getByTestId('rationale-1').textContent).toBe('Rb');
        expect(screen.getByTestId('choice-1').className).toContain('is-correct');
        expect(screen.getByTestId('choice-2').className).toContain('is-wrong');
        expect(onAttempts).toHaveBeenCalledWith([{ question_id: 'q1', chosen_index: 2, mode: 'tutor', time_ms: 4000, block_id: 'b1' }]);
        // Source button opens the passage.
        fireEvent.click(screen.getByTestId('question-source-toggle'));
        expect(screen.getByTestId('source-panel')).toBeTruthy();
        // Miss → card is offered on a wrong answer.
        expect(screen.getByTestId('miss-to-card')).toBeTruthy();
        key('n');
        expect(screen.getByTestId('question-stem').textContent).toBe('Stem q2?');
        key('2');
        key('Enter');
        expect(screen.getByTestId('question-feedback').textContent).toContain('questions.correct');
        expect(screen.queryByTestId('miss-to-card')).toBeNull();
        key('Enter');
        expect(screen.getByTestId('question-results')).toBeTruthy();
        expect(screen.getByTestId('results-score').textContent).toContain('50%');
    });

    it('"Make this a card" drafts a card; "Find related cards" offers Unsuspend for suspended ones', async () => {
        h.related.mockResolvedValue([
            { noteId: 'n1', deckId: 'd1', deckName: 'Endo', snippet: 'Which islet cells make insulin?', cardIds: ['c1'], suspendedCardIds: ['c1'], score: 4 },
        ]);
        renderBlock('tutor');
        key('a');
        key('Enter');
        await act(async () => { fireEvent.click(screen.getByTestId('make-card')); });
        expect(h.saveDrafts).toHaveBeenCalledWith([expect.objectContaining({
            front: '<p>Insulin cells?</p>', back: '<p><strong>Beta cells</strong></p><p>Rb</p>', source_doc_name: 'endo.md',
        })]);
        await act(async () => { fireEvent.click(screen.getByTestId('find-related')); });
        expect(h.related).toHaveBeenCalledWith('u', 'q1');
        await act(async () => { fireEvent.click(screen.getByTestId('unsuspend')); });
        expect(h.triage).toHaveBeenCalledWith('u', ['c1'], { suspended: 0 });
    });
});

describe('QuestionBlock — timed exam', () => {
    it('shows no right / wrong until the block ends, then a review of every question', () => {
        renderBlock('exam', 60);
        expect(screen.getByTestId('block-timer').textContent).toContain('2:00');
        key('a');
        key('Enter'); // confirm & next — no feedback
        expect(screen.queryByTestId('question-feedback')).toBeNull();
        expect(screen.getByTestId('question-stem').textContent).toBe('Stem q2?');
        key('p'); // back to q1, answer kept
        expect(screen.getByTestId('choice-0').getAttribute('aria-checked')).toBe('true');
        key('f');
        expect(screen.getByTestId('flag-question').textContent).toBe('questions.flagged');
        expect(onAttempts).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('finish-block'));
        expect(onAttempts).toHaveBeenCalledTimes(1);
        expect((onAttempts.mock.calls[0][0] as unknown[]).length).toBe(2);
        expect(screen.getByTestId('question-results')).toBeTruthy();
        expect(screen.getByTestId('results-score').textContent).toContain('0%');
        // Review shows explanations now.
        expect(screen.getAllByTestId('question-feedback').length).toBeGreaterThan(0);
    });

    it('ends the block when the timer runs out', () => {
        vi.useFakeTimers();
        try {
            renderBlock('exam', 20);
            key('b');
            clock = 41_000;
            act(() => { vi.advanceTimersByTime(1000); });
            expect(screen.getByTestId('question-results')).toBeTruthy();
            expect(screen.getByTestId('results-score').textContent).toContain('50%');
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('QuestionBlock — pretest', () => {
    it('frames the block as "guess first" and gives feedback after each guess', () => {
        renderBlock('pretest');
        expect(screen.getByTestId('pretest-banner').textContent).toBe('questions.pretest_banner');
        key('d');
        key('Enter');
        expect(screen.getByTestId('question-feedback')).toBeTruthy();
        expect(onAttempts.mock.calls[0][0][0]).toMatchObject({ mode: 'pretest' });
    });
});
