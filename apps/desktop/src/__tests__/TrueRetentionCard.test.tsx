// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { TrueRetentionSummary } from '../lib/retentionStats';

// SEKEL-163: the true-retention card compares against the user's target in plain words.

const nav = { goToProfile: vi.fn() };
vi.mock('../hooks/useAppNavigation', () => ({ useAppNavigation: () => nav }));
vi.mock('../stores/authStore', () => ({
    useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u' } }),
}));
const prefs = { desiredRetention: 0.9 };
vi.mock('../stores/uiPrefsStore', () => ({
    useUiPrefsStore: (sel: (s: unknown) => unknown) => sel(prefs),
}));
const data: { value: TrueRetentionSummary | undefined } = { value: undefined };
vi.mock('../hooks/useStatistics', () => ({ useTrueRetention: () => ({ data: data.value }) }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        i18n: { language: 'en' },
        t: (k: string, o?: Record<string, unknown>) => {
            if (!o) return k;
            const vals = Object.entries(o).map(([n, v]) => `${n}=${String(v)}`);
            return `${k}[${vals.join(';')}]`;
        },
    }),
}));

import { TrueRetentionCard } from '../components/Statistics/TrueRetentionCard';

const summary = (rate: number, total = 120): TrueRetentionSummary => ({
    last30: { passed: Math.round((rate / 100) * total), total, rate },
    monthly: [
        { month: '2026-09', passed: 0, total: 0, rate: null },
        { month: '2026-10', passed: 0, total: 0, rate: null },
        { month: '2026-11', passed: Math.round((rate / 100) * total), total, rate },
    ],
});

beforeEach(() => {
    vi.clearAllMocks();
    prefs.desiredRetention = 0.9;
});
afterEach(() => cleanup());

describe('TrueRetentionCard', () => {
    it('says "forgetting more than planned" when true retention is below target', () => {
        data.value = summary(86);
        render(<TrueRetentionCard />);
        expect(screen.getByTestId('true-retention-status').textContent)
            .toContain('stats.status_below[actual=86;target=90]');
    });

    it('says on target within the band, against the user\'s own target', () => {
        prefs.desiredRetention = 0.85;
        data.value = summary(86);
        render(<TrueRetentionCard />);
        expect(screen.getByTestId('true-retention-status').textContent)
            .toContain('stats.status_on_target[actual=86;target=85]');
    });

    it('does not judge with too few reviews', () => {
        data.value = summary(50, 4);
        render(<TrueRetentionCard />);
        expect(screen.getByTestId('true-retention-status').textContent).toContain('stats.status_not_enough');
    });

    it('lists months newest first, from the first month with reviews, and links to the setting', () => {
        data.value = summary(91);
        data.value.monthly[1] = { month: '2026-10', passed: 9, total: 10, rate: 90 };
        render(<TrueRetentionCard />);
        const rows = screen.getAllByRole('row').slice(1).map((r) => r.textContent);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toContain('91%');
        expect(rows[1]).toContain('90%');
        fireEvent.click(screen.getByText('stats.change_target'));
        expect(nav.goToProfile).toHaveBeenCalledWith('study');
    });
});
