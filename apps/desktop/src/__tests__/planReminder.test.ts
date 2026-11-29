import { describe, it, expect, vi } from 'vitest';

// SEKEL-166: a due reminder for someone with a study plan names their cue,
// in the user's language.

vi.mock('electron', () => ({ Notification: vi.fn(), BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('electron-store', () => ({ default: vi.fn() }));
vi.mock('@sekel/observability', () => ({
    instrumentedHandle: vi.fn(),
    createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
    consoleTransport: {},
}));
vi.mock('../main/db/service', () => ({ fetchAllDueCardsCount: vi.fn(), fetchUserReviewHistory: vi.fn() }));
vi.mock('../main/db/index', () => ({ getDb: vi.fn() }));

import { planReminderBody, sanitizePlanCue } from '../ipc/notifications';
import { setMainLanguage } from '../main/i18nMain';

describe('planReminderBody', () => {
    it('uses the preset cue phrase, localized', () => {
        setMainLanguage('en');
        expect(planReminderBody('due', 12, { cue: 'library', cueText: null }))
            .toBe('Time for your review at the library — 12 cards are waiting.');
        expect(planReminderBody('due', 1, { cue: 'before_bed', cueText: null }))
            .toBe('Time for your review before bed — 1 card is waiting.');
        setMainLanguage('de');
        expect(planReminderBody('due', 3, { cue: 'library', cueText: null }))
            .toBe('Zeit für deine Wiederholung in der Bibliothek — 3 Karten warten.');
        setMainLanguage('en');
    });

    it('uses the user\'s own words for a custom cue', () => {
        expect(planReminderBody('due', 5, { cue: null, cueText: 'at my desk' }))
            .toBe('Time for your review at my desk — 5 cards are waiting.');
    });

    it('leaves other reminder types and plan-less users on the rotating copy', () => {
        expect(planReminderBody('streak', 5, { cue: 'library', cueText: null })).toBeNull();
        expect(planReminderBody('due', 5, null)).toBeNull();
    });
});

describe('sanitizePlanCue', () => {
    it('accepts a well-formed cue and trims custom text', () => {
        expect(sanitizePlanCue({ cue: 'library', cueText: null })).toEqual({ cue: 'library', cueText: null });
        expect(sanitizePlanCue({ cue: null, cueText: '  at my desk ' })).toEqual({ cue: null, cueText: 'at my desk' });
    });
    it('rejects junk', () => {
        expect(sanitizePlanCue(null)).toBeNull();
        expect(sanitizePlanCue({ cue: '../../etc', cueText: '' })).toBeNull();
        expect(sanitizePlanCue({ cueText: 'x'.repeat(100) })?.cueText).toHaveLength(60);
    });
});
