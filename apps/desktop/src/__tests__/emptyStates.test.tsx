// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

// SEKEL-166: empty states that act — the three get-started actions (Decks /
// Dashboard), Statistics before the first review, Drafts with none saved.

const h = vi.hoisted(() => ({
    exam: null as null | { exam_key: string; exam_label: string },
    decks: [] as { id: string; name: string }[],
    nav: {
        goToDecks: vi.fn(), goToDocuments: vi.fn(), goToStudy: vi.fn(), goToStudyHub: vi.fn(),
    },
    pathname: '/',
    requestIntent: vi.fn(),
    showToast: vi.fn(),
    invalidate: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) =>
            o ? `${k}[${Object.entries(o).map(([n, v]) => `${n}=${String(v)}`).join(';')}]` : k,
        i18n: { language: 'de' },
    }),
}));
vi.mock('react-router-dom', () => ({
    useLocation: () => ({ pathname: h.pathname }),
    useSearchParams: () => [new URLSearchParams()],
    useNavigate: () => vi.fn(),
}));
vi.mock('../hooks/useQuestions', () => ({ useQuestionDrafts: () => ({ data: [] }) }));
vi.mock('../components/Statistics/QuestionBankStatsCard', () => ({ QuestionBankStatsCard: () => null }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: h.invalidate }) }));
vi.mock('../components/UI', () => ({
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    Button: ({ children, isLoading, variant, icon, size, ...rest }: Record<string, unknown> & { children: ReactNode }) =>
        <button {...rest}>{children}</button>,
    useToast: () => ({ showToast: h.showToast }),
    Tabs: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    TabList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Tab: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    TabPanel: ({ children }: { children: ReactNode }) => <div data-testid="tab-panel">{children}</div>,
    Select: () => <select />,
}));
vi.mock('../stores/authStore', () => ({
    // StatisticsPage reads the whole store, the others use a selector.
    useAuthStore: (sel?: (s: unknown) => unknown) => (sel ? sel({ user: { id: 'u1' } }) : { user: { id: 'u1' } }),
}));
vi.mock('../hooks/useExamProfile', () => ({ useExamProfile: () => ({ data: h.exam }) }));
vi.mock('../hooks/useAppNavigation', () => ({ useAppNavigation: () => h.nav }));
vi.mock('../lib/commandPalette/intents', () => ({ requestIntent: h.requestIntent }));
vi.mock('../hooks/useDecks', () => ({ useDecks: () => ({ data: h.decks }) }));

// Drafts
vi.mock('../hooks/useDrafts', () => ({ useDrafts: () => ({ data: [], isLoading: false }), draftKeys: { all: ['drafts'] } }));
vi.mock('../lib/draftQueries', () => ({ clearDrafts: vi.fn() }));
vi.mock('../components/Drafts/DraftReviewContainer', () => ({ default: () => <div>review</div> }));

// Statistics
vi.mock('../hooks/useSessions', () => ({ useReviewHistory: () => ({ data: [], isSuccess: true }) }));
vi.mock('../hooks/useStatistics', () => ({
    useTodaySummary: () => ({ data: undefined }),
    useCardCountsByMaturity: () => ({ data: undefined }),
    useRetentionByMaturity: () => ({ data: undefined }),
    useMissedCardStats: () => ({ data: undefined, isLoading: false }),
    useMissRateTrend: () => ({ data: [] }),
}));
vi.mock('@sekel/components', () => ({
    TodaySummaryCard: () => null, CardCountsPieChart: () => null, RetentionTable: () => null,
    ReviewHeatmap: () => <div data-testid="heatmap" />, MissRateTrendChart: () => null,
}));
vi.mock('../components/Statistics/MissedTopicsBreakdown', () => ({ MissedTopicsBreakdown: () => null }));
vi.mock('../components/Statistics/TrueRetentionCard', () => ({ TrueRetentionCard: () => null }));
vi.mock('../components/Statistics/DueForecastPanel', () => ({ DueForecastPanel: () => null }));

import GetStartedEmptyState from '../components/Onboarding/GetStartedEmptyState';
import DraftsPage from '../components/Drafts/DraftsPage';
import StatisticsPage from '../components/Statistics/StatisticsPage';

const createSampleDeck = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    h.exam = null;
    h.decks = [];
    h.pathname = '/';
    h.invalidate.mockResolvedValue(undefined);
    createSampleDeck.mockResolvedValue({ deckId: 'deck-1', deckName: 'Sample: USMLE Step 1 starter', cardCount: 12 });
    (window as unknown as { electronAPI: unknown }).electronAPI = { db: { createSampleDeck } };
});
afterEach(() => cleanup());

describe('GetStartedEmptyState', () => {
    it('offers import, generate and a sample deck for the user\'s exam', () => {
        h.exam = { exam_key: 'step1', exam_label: 'USMLE Step 1' };
        render(<GetStartedEmptyState surface="decks" />);
        expect(screen.getByTestId('get-started-decks')).toBeTruthy();
        expect(screen.getByTestId('get-started-import').textContent).toContain('getStarted.import_title');
        expect(screen.getByTestId('get-started-generate').textContent).toContain('getStarted.generate_title');
        expect(screen.getByTestId('get-started-sample').textContent).toContain('getStarted.sample_exam_title[exam=USMLE Step 1]');
        expect(screen.getByText('getStarted.lead')).toBeTruthy();
    });

    it('without an exam-specific deck it offers the generic "How SEKEL works" sample', () => {
        h.exam = { exam_key: 'nclex-rn', exam_label: 'NCLEX-RN' };
        render(<GetStartedEmptyState surface="dashboard" />);
        expect(screen.getByTestId('get-started-sample').textContent).toContain('getStarted.sample_title');
        expect(screen.getByTestId('get-started-sample').textContent).toContain('getStarted.sample_desc');
    });

    it('the sample action inserts the deck in the UI language and starts studying it', async () => {
        h.exam = { exam_key: 'step1', exam_label: 'USMLE Step 1' };
        render(<GetStartedEmptyState surface="dashboard" />);
        fireEvent.click(screen.getByTestId('get-started-sample'));
        await waitFor(() => expect(h.nav.goToStudy).toHaveBeenCalledWith('deck-1'));
        expect(createSampleDeck).toHaveBeenCalledWith('u1', 'usmle-step1', 'de');
        expect(h.invalidate).toHaveBeenCalledWith({ queryKey: ['decks'] });
        expect(h.showToast).toHaveBeenCalledWith(expect.stringContaining('getStarted.sample_added'), 'success');
    });

    it('a failed insert shows an error and stays put', async () => {
        createSampleDeck.mockRejectedValue(new Error('boom'));
        render(<GetStartedEmptyState surface="decks" />);
        fireEvent.click(screen.getByTestId('get-started-sample'));
        await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('getStarted.sample_error', 'error'));
        expect(h.nav.goToStudy).not.toHaveBeenCalled();
    });

    it('import asks the Decks screen\'s import flow (navigating there first from the Dashboard)', () => {
        render(<GetStartedEmptyState surface="dashboard" />);
        fireEvent.click(screen.getByTestId('get-started-import'));
        expect(h.nav.goToDecks).toHaveBeenCalled();
        expect(h.requestIntent).toHaveBeenCalledWith({ type: 'import' });
    });

    it('generate opens the document generator', () => {
        h.pathname = '/decks';
        render(<GetStartedEmptyState surface="decks" />);
        fireEvent.click(screen.getByTestId('get-started-generate'));
        expect(h.nav.goToDocuments).toHaveBeenCalled();
    });
});

describe('Statistics before the first review', () => {
    it('says stats come after the first session, with a CTA to add cards when there are no decks', () => {
        render(<StatisticsPage />);
        expect(screen.getByTestId('stats-empty')).toBeTruthy();
        expect(screen.getByText('stats.empty_title')).toBeTruthy();
        expect(screen.queryByTestId('heatmap')).toBeNull();
        fireEvent.click(screen.getByTestId('stats-empty-cta'));
        expect(h.nav.goToDecks).toHaveBeenCalled();
    });

    it('with decks the CTA starts studying', () => {
        h.decks = [{ id: 'd1', name: 'Deck' }];
        render(<StatisticsPage />);
        expect(screen.getByTestId('stats-empty-cta').textContent).toBe('stats.empty_cta_study');
        fireEvent.click(screen.getByTestId('stats-empty-cta'));
        expect(h.nav.goToStudyHub).toHaveBeenCalled();
    });
});

describe('Drafts with none saved', () => {
    it('offers to generate cards', () => {
        render(<DraftsPage />);
        expect(screen.getByTestId('drafts-empty')).toBeTruthy();
        fireEvent.click(screen.getByTestId('drafts-empty-generate'));
        expect(h.nav.goToDocuments).toHaveBeenCalled();
    });
});
