// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { DraftCard } from '../lib/types';

// SEKEL-165: the curated drafts review — keyboard flow, batch actions,
// flags sorted first, "Flagged only", inline edit, split into cloze, source.

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) => (o && 'count' in o ? `${k}:${String(o.count)}` : k),
    }),
}));
vi.mock('../components/UI', () => ({
    Button: ({ children, onClick, disabled, title, ...rest }: { children?: ReactNode; onClick?: () => void; disabled?: boolean; title?: string; 'data-testid'?: string; 'aria-label'?: string; 'aria-pressed'?: boolean }) => (
        <button type="button" onClick={onClick} disabled={disabled} title={title} data-testid={rest['data-testid']} aria-label={rest['aria-label']} aria-pressed={rest['aria-pressed']}>{children}</button>
    ),
    Select: ({ value, onChange, options, placeholder, ...rest }: { value: string; onChange: (e: { target: { value: string } }) => void; options: { value: string; label: string }[]; placeholder?: string; 'aria-label'?: string }) => (
        <select value={value} onChange={(e) => onChange({ target: { value: e.target.value } })} aria-label={rest['aria-label']}>
            <option value="">{placeholder}</option>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
    ),
}));

import DraftReview, { type DraftReviewProps } from '../components/Drafts/DraftReview';

function draft(id: string, front: string, back: string, minute: number, extra: Partial<DraftCard> = {}): DraftCard {
    return {
        id, user_id: 'u1', front, back, source: null,
        created_at: `2026-11-29T10:${String(minute).padStart(2, '0')}:00.000Z`,
        ...extra,
    };
}

const CLEAN_1 = draft('c1', 'Which hormone lowers blood glucose?', 'Insulin', 1);
const LIST = draft('l1', 'Major Jones criteria?', 'Carditis, polyarthritis and chorea', 2);
const CLEAN_2 = draft('c2', 'Drug of choice for absence seizures?', 'Ethosuximide', 3);
const UNGROUNDED = draft('u1', 'What does insulin inhibit?', 'Hormone-sensitive lipase', 4, {
    source_doc_name: 'endo.md',
    source_ref: '{"chunk":1}',
    source_excerpt: 'Insulin is secreted by beta cells.',
});

function setup(overrides: Partial<DraftReviewProps> = {}) {
    const props: DraftReviewProps = {
        drafts: [CLEAN_1, LIST, CLEAN_2, UNGROUNDED],
        deckId: 'deck-1',
        onDeckChange: vi.fn(),
        deckOptions: [{ value: 'deck-1', label: 'Deck 1' }],
        existingFronts: [],
        onAccept: vi.fn(),
        onReject: vi.fn(),
        onEdit: vi.fn(),
        onSplit: vi.fn(),
        onNeedDeck: vi.fn(),
        ...overrides,
    };
    const utils = render(<DraftReview {...props} />);
    return { props, ...utils };
}

const rowIds = () => screen.getAllByTestId('draft-row').map((r) => r.getAttribute('data-draft-id'));
const currentId = () => screen.getAllByTestId('draft-row').find((r) => r.getAttribute('aria-current') === 'true')?.getAttribute('data-draft-id');
const press = (key: string, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(document, { key, ...init });

afterEach(() => cleanup());

describe('DraftReview ordering and flags', () => {
    it('lists flagged drafts first, oldest first within each group', () => {
        setup();
        expect(rowIds()).toEqual(['l1', 'u1', 'c1', 'c2']);
    });

    it('shows flag chips and filters to flagged drafts', () => {
        setup();
        const listRow = screen.getAllByTestId('draft-row')[0];
        expect(within(listRow).getByTestId('flag-list')).toBeTruthy();
        expect(within(screen.getAllByTestId('draft-row')[1]).getByTestId('flag-not_in_source')).toBeTruthy();

        fireEvent.click(screen.getByTestId('flagged-only'));
        expect(rowIds()).toEqual(['l1', 'u1']);
    });
});

describe('DraftReview keyboard flow', () => {
    it('J/K and arrows move; A accepts and X rejects the current draft', () => {
        const { props } = setup();
        expect(currentId()).toBe('l1');
        press('j');
        expect(currentId()).toBe('u1');
        press('ArrowDown');
        expect(currentId()).toBe('c1');
        press('k');
        expect(currentId()).toBe('u1');
        press('ArrowUp');
        press('ArrowUp'); // clamps at the top
        expect(currentId()).toBe('l1');

        press('j');
        press('a');
        expect(props.onAccept).toHaveBeenCalledWith(['u1']);
        press('x');
        expect(props.onReject).toHaveBeenCalledWith(['u1']);
    });

    it('Shift+A accepts every shown draft', () => {
        const { props } = setup();
        fireEvent.click(screen.getByTestId('flagged-only'));
        press('A', { shiftKey: true });
        expect(props.onAccept).toHaveBeenCalledWith(['l1', 'u1']);
    });

    it('asks for a deck instead of accepting when none is chosen', () => {
        const { props } = setup({ deckId: '' });
        press('a');
        expect(props.onAccept).not.toHaveBeenCalled();
        expect(props.onNeedDeck).toHaveBeenCalled();
    });

    it('moves the cursor to the next draft when the current one goes away', () => {
        const { props, rerender } = setup();
        press('j'); // u1
        rerender(<DraftReview {...props} drafts={[CLEAN_1, LIST, CLEAN_2]} />);
        expect(currentId()).toBe('c1');
    });

    it('ignores keys while typing and with Ctrl held', () => {
        const { props } = setup();
        press('a', { ctrlKey: true });
        expect(props.onAccept).not.toHaveBeenCalled();
        const select = screen.getByLabelText('drafts.target_deck');
        select.focus();
        fireEvent.keyDown(select, { key: 'x' });
        expect(props.onReject).not.toHaveBeenCalled();
    });

    it('E edits inline; Ctrl+Enter saves, Esc cancels', async () => {
        const { props } = setup();
        press('e');
        const front = screen.getByLabelText('drafts.front') as HTMLTextAreaElement;
        expect(front.value).toBe('Major Jones criteria?');
        // Keys typed into the editor never trigger review actions.
        fireEvent.keyDown(front, { key: 'x' });
        expect(props.onReject).not.toHaveBeenCalled();
        fireEvent.change(front, { target: { value: 'Major Jones criteria (3 of 5)?' } });
        fireEvent.keyDown(front, { key: 'Enter', ctrlKey: true });
        await waitFor(() => expect(props.onEdit).toHaveBeenCalledWith('l1', {
            front: 'Major Jones criteria (3 of 5)?',
            back: 'Carditis, polyarthritis and chorea',
        }));

        press('e');
        fireEvent.keyDown(screen.getByLabelText('drafts.front'), { key: 'Escape' });
        expect(screen.queryByLabelText('drafts.front')).toBeNull();
        expect(props.onEdit).toHaveBeenCalledTimes(1);
    });

    it('Space selects the current draft; O toggles its source', () => {
        setup();
        press('j'); // u1, which has a source
        press(' ');
        expect(screen.getByTestId('draft-review-count').textContent).toBe('drafts.selected_count:1');
        press('o');
        expect(screen.getByTestId('source-panel')).toBeTruthy();
        expect(screen.getByTestId('source-excerpt').textContent).toBe('Insulin is secreted by beta cells.');
        press('o');
        expect(screen.queryByTestId('source-panel')).toBeNull();
    });
});

describe('DraftReview batch actions', () => {
    it('accepts and rejects the checked drafts', () => {
        const { props } = setup();
        const boxes = screen.getAllByLabelText('drafts.select_one');
        fireEvent.click(boxes[2]); // c1
        fireEvent.click(boxes[3]); // c2
        fireEvent.click(screen.getByText('drafts.accept_selected:2'));
        expect(props.onAccept).toHaveBeenCalledWith(['c1', 'c2']);
        fireEvent.click(screen.getByText('drafts.reject_selected:2'));
        expect(props.onReject).toHaveBeenCalledWith(['c1', 'c2']);
    });

    it('select-all picks every shown draft; Accept all accepts them when nothing is checked', () => {
        const { props } = setup();
        fireEvent.click(screen.getByText('drafts.accept_all:4'));
        expect(props.onAccept).toHaveBeenCalledWith(['l1', 'u1', 'c1', 'c2']);
        fireEvent.click(screen.getByLabelText('drafts.select_all'));
        expect(screen.getByTestId('draft-review-count').textContent).toBe('drafts.selected_count:4');
    });

    it('offers Split into cloze on list answers', () => {
        const { props } = setup();
        fireEvent.click(screen.getByTestId('split-cloze'));
        const [id, parts] = (props.onSplit as ReturnType<typeof vi.fn>).mock.calls[0];
        expect(id).toBe('l1');
        expect(parts).toHaveLength(3);
        expect(parts[0].front).toContain('{{c1::Carditis}}');
    });

    it('flags a draft that duplicates a card in the target deck', () => {
        setup({ existingFronts: ['Drug of choice for absence seizures?'] });
        const row = screen.getAllByTestId('draft-row').find((r) => r.getAttribute('data-draft-id') === 'c2')!;
        expect(within(row).getByTestId('flag-duplicate')).toBeTruthy();
    });
});
