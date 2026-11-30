// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

// SEKEL-166: the "When and where will you study?" step in exam onboarding —
// validation, skipping, and saving (time → reminder schedule, plan → ui_state).

const h = vi.hoisted(() => {
    const state = {
        profile: {
            id: 'u1',
            reminder_times: ['09:00'] as string[],
            notifications_enabled: false,
            ui_state: { tours_seen: { plan: true } } as Record<string, unknown>,
        },
        upsertProfile: vi.fn(),
    };
    state.upsertProfile.mockImplementation(async (_id: string, updates: Record<string, unknown>) => {
        state.profile = { ...state.profile, ...updates } as typeof state.profile;
    });
    const useProfileStore = Object.assign((sel: (s: typeof state) => unknown) => sel(state), { getState: () => state });
    return { state, useProfileStore, mutateAsync: vi.fn(), showToast: vi.fn() };
});

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) =>
            o ? `${k}[${Object.entries(o).map(([n, v]) => `${n}=${String(v)}`).join(';')}]` : k,
        i18n: { language: 'en' },
    }),
}));
vi.mock('../components/UI', () => ({
    Modal: ({ isOpen, title, children, footer }: { isOpen: boolean; title: string; children: ReactNode; footer: ReactNode }) =>
        isOpen ? <div><h2>{title}</h2>{children}<footer>{footer}</footer></div> : null,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    Button: ({ children, isLoading, variant, icon, ...rest }: Record<string, unknown> & { children: ReactNode }) =>
        <button {...rest}>{children}</button>,
    Loader: () => <div>loading</div>,
    useToast: () => ({ showToast: h.showToast }),
}));
vi.mock('../hooks/useExamProfile', () => ({
    useExamList: () => ({ data: [{ id: 1, label: 'USMLE Step 1', exam_key: 'step1' }], isLoading: false }),
    useUpsertExamProfile: () => ({ mutateAsync: h.mutateAsync }),
}));
vi.mock('../hooks/useDecks', () => ({ useDecks: () => ({ data: [{ id: 'd1', name: 'Deck 1' }], isLoading: false }) }));
vi.mock('../lib/queries', () => ({ fetchAllCardsForDeck: async () => [] }));
vi.mock('../hooks/useAppNavigation', () => ({ useAppNavigation: () => ({ goToDecks: vi.fn() }) }));
vi.mock('../stores/authStore', () => ({
    useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u1' } }),
}));
vi.mock('../stores/profileStore', () => ({ useProfileStore: h.useProfileStore }));

import { ExamOnboardingModal } from '../components/ExamOnboarding/ExamOnboardingModal';

const configure = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    h.mutateAsync.mockResolvedValue({});
    h.state.profile = {
        id: 'u1',
        reminder_times: ['09:00'],
        notifications_enabled: false,
        ui_state: { tours_seen: { plan: true } },
    };
    (window as unknown as { electronAPI: unknown }).electronAPI = {
        notify: { configure },
        yield: { classifyBatch: vi.fn().mockResolvedValue({}) },
    };
});
afterEach(() => cleanup());

function renderAtPlanStep() {
    const onComplete = vi.fn();
    render(<ExamOnboardingModal isOpen onClose={vi.fn()} onComplete={onComplete} />);
    fireEvent.click(screen.getByText('USMLE Step 1'));
    fireEvent.click(screen.getByText('exam.next'));
    fireEvent.click(screen.getByText('Deck 1'));
    fireEvent.click(screen.getByText('exam.next'));
    fireEvent.click(screen.getByText('exam.date_skip'));
    return { onComplete };
}

describe('ExamOnboardingModal — study plan step', () => {
    it('comes after the date step and previews the if-then plan, defaulting to the existing reminder time', () => {
        renderAtPlanStep();
        expect(screen.getByText('exam.onboarding_step_plan')).toBeTruthy();
        expect((screen.getByTestId('plan-time') as HTMLInputElement).value).toBe('09:00');
        expect(screen.getByTestId('plan-sentence').textContent).toContain('studyPlan.sentence[');
        fireEvent.click(screen.getByTestId('plan-cue-library'));
        expect(screen.getByTestId('plan-sentence').textContent).toContain('studyPlan.sentence_cue[');
        expect(screen.getByTestId('plan-sentence').textContent).toContain('cue=studyPlan.cue_phrase.library');
    });

    it('validates: no time → error shown and Finish disabled', () => {
        renderAtPlanStep();
        fireEvent.change(screen.getByTestId('plan-time'), { target: { value: '' } });
        expect(screen.getByTestId('plan-error').textContent).toContain('studyPlan.error_time');
        expect((screen.getByTestId('plan-confirm') as HTMLButtonElement).disabled).toBe(true);
        expect(screen.queryByTestId('plan-sentence')).toBeNull();
    });

    it('a custom cue replaces the chip', () => {
        renderAtPlanStep();
        fireEvent.click(screen.getByTestId('plan-cue-library'));
        fireEvent.change(screen.getByTestId('plan-cue-custom'), { target: { value: 'at my desk' } });
        expect(screen.getByTestId('plan-cue-library').getAttribute('aria-pressed')).toBe('false');
        expect(screen.getByTestId('plan-sentence').textContent).toContain('cue=at my desk');
    });

    it('saves the time to the reminder schedule and the cue + minutes to ui_state', async () => {
        const { onComplete } = renderAtPlanStep();
        fireEvent.change(screen.getByTestId('plan-time'), { target: { value: '07:30' } });
        fireEvent.click(screen.getByTestId('plan-cue-library'));
        fireEvent.click(screen.getByTestId('plan-minutes-30'));
        fireEvent.click(screen.getByTestId('plan-confirm'));
        await waitFor(() => expect(onComplete).toHaveBeenCalled());

        expect(h.mutateAsync).toHaveBeenCalledWith({ userId: 'u1', examId: 1, examDate: null });
        expect(h.state.upsertProfile).toHaveBeenCalledTimes(1);
        const [, updates] = h.state.upsertProfile.mock.calls[0];
        expect(updates.reminder_times).toEqual(['07:30', '09:00']);
        expect(updates.notifications_enabled).toBe(true);
        expect(updates.ui_state.tours_seen).toEqual({ plan: true });
        expect(updates.ui_state.study_plan).toMatchObject({ time: '07:30', cue: 'library', cue_text: null, minutes: 30 });
        expect(configure).toHaveBeenCalledWith({
            userId: 'u1',
            enabled: true,
            reminderTimes: ['07:30', '09:00'],
            planCue: { cue: 'library', cueText: null },
        });
    });

    it('"Remind me" off saves the plan without touching reminders', async () => {
        const { onComplete } = renderAtPlanStep();
        fireEvent.click(screen.getByTestId('plan-remind'));
        fireEvent.click(screen.getByTestId('plan-confirm'));
        await waitFor(() => expect(onComplete).toHaveBeenCalled());
        const [, updates] = h.state.upsertProfile.mock.calls[0];
        expect(updates).not.toHaveProperty('reminder_times');
        expect(updates.ui_state.study_plan).toMatchObject({ time: '09:00', minutes: 20 });
    });

    it('is skippable: finishes the exam setup without saving a plan', async () => {
        const { onComplete } = renderAtPlanStep();
        fireEvent.click(screen.getByTestId('plan-skip'));
        await waitFor(() => expect(onComplete).toHaveBeenCalled());
        expect(h.mutateAsync).toHaveBeenCalledTimes(1);
        expect(h.state.upsertProfile).not.toHaveBeenCalled();
        expect(configure).not.toHaveBeenCalled();
    });
});
