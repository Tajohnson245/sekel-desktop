// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import en from '../locales/en/translation.json';
import de from '../locales/de/translation.json';
import StreakPanel from '../components/Dashboard/StreakPanel';
import { computeStreak } from '../lib/streak';
import { addDaysToDateKey } from '../lib/localDate';

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: 'en',
    initAsync: false,
    interpolation: { escapeValue: false },
    resources: { en: { translation: en }, de: { translation: de } },
});

const TODAY = '2026-11-29';
const d = (o: number) => addDaysToDateKey(TODAY, o);

function renderPanel(dates: string[], handlers = { onStartStudy: vi.fn(), onCatchUp: vi.fn() }) {
    const streak = computeStreak(dates, TODAY);
    render(
        <I18nextProvider i18n={i18n}>
            <StreakPanel streak={streak} today={TODAY} {...handlers} />
        </I18nextProvider>,
    );
    return handlers;
}

afterEach(() => {
    cleanup();
    void i18n.changeLanguage('en');
});

describe('StreakPanel', () => {
    it('shows the streak, week progress and freezes for an active streak', () => {
        renderPanel([d(-4), d(-3), d(-2), d(-1), d(0)]);
        expect(screen.getByText('5-day streak')).toBeTruthy();
        expect(screen.getByTestId('streak-week-count').textContent).toBe('5 of 7 days this week');
        expect(screen.getByText('2 freezes ready')).toBeTruthy();
        expect(screen.queryByTestId('streak-cta')).toBeNull();
    });

    it('tells the user when a freeze saved the streak yesterday', () => {
        renderPanel([d(-5), d(-4), d(-3), d(-2), d(0)]);
        expect(screen.getByTestId('freeze-saved').textContent).toBe('A freeze saved your streak yesterday');
        expect(screen.getByText('1 freeze ready')).toBeTruthy();
    });

    it('never shows a lost streak — a short gap invites a new streak', () => {
        const h = renderPanel([d(-6), d(-5), d(-4)]); // 3 missed days > 2 freezes, gap of 4 → welcome back
        expect(screen.queryByText(/0-day/)).toBeNull();
        expect(screen.getByText("Welcome back — here's a 5-minute catch-up")).toBeTruthy();
        fireEvent.click(screen.getByTestId('streak-cta'));
        expect(h.onCatchUp).toHaveBeenCalledOnce();
    });

    it('a recent break (freezes already spent) says start a new streak', () => {
        // -8/-7 used both freezes; studied -6..-2 (not 7 in a row, so none earned back);
        // missing yesterday ends the run. Last study was two days ago → "start a new streak".
        const h = renderPanel([d(-10), d(-9), d(-6), d(-5), d(-4), d(-3), d(-2)]);
        expect(screen.getByText('Start a new streak today')).toBeTruthy();
        expect(screen.getByText('Earn a freeze every 7 study days')).toBeTruthy();
        fireEvent.click(screen.getByTestId('streak-cta'));
        expect(h.onStartStudy).toHaveBeenCalledOnce();
    });

    it('renders in German', async () => {
        await i18n.changeLanguage('de');
        renderPanel([d(-1), d(0)]);
        expect(screen.getByText('2 Tage in Folge')).toBeTruthy();
        expect(screen.getByTestId('streak-week-count').textContent).toBe('2 von 7 Tagen diese Woche');
    });
});
