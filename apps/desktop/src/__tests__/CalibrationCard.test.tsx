// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { summarizeCalibration, type CalibrationRow, type CalibrationSummary } from '../lib/confidence';

// SEKEL-168: the Statistics calibration card.

const nav = { goToProfile: vi.fn() };
vi.mock('../hooks/useAppNavigation', () => ({ useAppNavigation: () => nav }));
vi.mock('../stores/authStore', () => ({
    useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'u' } }),
}));
const data: { value: CalibrationSummary | undefined } = { value: undefined };
const hookCalls: unknown[][] = [];
vi.mock('../hooks/useStatistics', () => ({
    useConfidenceCalibration: (...args: unknown[]) => {
        hookCalls.push(args);
        return { data: data.value };
    },
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (k: string, o?: Record<string, unknown>) => {
            if (!o) return k;
            const vals = Object.entries(o).map(([n, v]) => `${n}=${String(v)}`);
            return `${k}[${vals.join(';')}]`;
        },
    }),
}));

import { CalibrationCard } from '../components/Statistics/CalibrationCard';

function summary(sureRight: number, sureWrong: number, unsureRight: number, unsureWrong: number, days = 30): CalibrationSummary {
    const rows: CalibrationRow[] = [
        ...Array.from({ length: sureRight }, () => ({ confidence: 1, rating: 'good' })),
        ...Array.from({ length: sureWrong }, () => ({ confidence: 1, rating: 'again' })),
        ...Array.from({ length: unsureRight }, () => ({ confidence: 0, rating: 'good' })),
        ...Array.from({ length: unsureWrong }, () => ({ confidence: 0, rating: 'again' })),
    ];
    return summarizeCalibration(rows, days);
}

beforeEach(() => {
    vi.clearAllMocks();
    hookCalls.length = 0;
});
afterEach(() => cleanup());

describe('CalibrationCard', () => {
    it('with fewer than 20 tagged reviews, points to the setting instead of a chart', () => {
        data.value = summary(5, 1, 2, 1);
        render(<CalibrationCard />);
        expect(screen.getByTestId('calibration-empty').textContent).toContain('confidence.stats_not_enough[min=20;count=9]');
        expect(screen.queryByTestId('calibration-sure')).toBeNull();
        fireEvent.click(screen.getByText('confidence.stats_open_settings'));
        expect(nav.goToProfile).toHaveBeenCalledWith('study');
    });

    it('shows % right when sure vs unsure, confident misses and a well-calibrated verdict', () => {
        data.value = summary(47, 3, 6, 4);
        render(<CalibrationCard />);
        expect(screen.getByTestId('calibration-sure').textContent).toContain('94%');
        expect(screen.getByTestId('calibration-unsure').textContent).toContain('60%');
        expect(screen.getByTestId('calibration-misses').textContent).toContain('3');
        expect(screen.getByTestId('calibration-verdict').textContent).toBe('confidence.verdict_well_calibrated[sure=94;unsure=60]');
    });

    it('tells an overconfident learner to slow down on sure cards', () => {
        data.value = summary(14, 6, 5, 5);
        render(<CalibrationCard />);
        expect(screen.getByTestId('calibration-verdict').textContent).toContain('confidence.verdict_overconfident[sure=70');
    });

    it('switches between 30 and 90 days', () => {
        data.value = summary(47, 3, 6, 4);
        render(<CalibrationCard />);
        expect(hookCalls.at(-1)).toEqual(['u', 30]);
        fireEvent.click(screen.getByText('confidence.stats_days[count=90]'));
        expect(hookCalls.at(-1)).toEqual(['u', 90]);
    });
});
