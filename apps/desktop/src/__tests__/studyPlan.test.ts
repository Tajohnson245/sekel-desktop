import { describe, it, expect } from 'vitest';
import i18next from 'i18next';
import en from '../locales/en/translation.json';
import de from '../locales/de/translation.json';
import zh from '../locales/zh/translation.json';
import {
    formatPlanSentence,
    formatPlanTime,
    mergeReminderTimes,
    readStudyPlan,
    serializeStudyPlan,
    validateStudyPlan,
    defaultPlanTime,
    planCueFor,
    studyPlanProfileUpdates,
    type StudyPlan,
} from '../lib/studyPlan';


// SEKEL-166: the study plan (implementation intention) — validation, storage
// in ui_state, reminder merge, and the localized if-then sentence.

const i18n = i18next.createInstance();
void i18n.init({
    lng: 'en',
    fallbackLng: 'en',
    initAsync: false,
    interpolation: { escapeValue: false },
    resources: { en: { translation: en }, de: { translation: de }, zh: { translation: zh } },
});
const tFor = (lng: string) => {
    const fixed = i18n.getFixedT(lng);
    return (k: string, o?: Record<string, unknown>) => String(fixed(k, o as never));
};

const PLAN: StudyPlan = { time: '19:30', cue: 'library', cueText: null, minutes: 20 };

describe('validateStudyPlan', () => {
    it('accepts a complete plan', () => {
        expect(validateStudyPlan(PLAN)).toBeNull();
    });
    it('rejects a missing or malformed time', () => {
        expect(validateStudyPlan({ ...PLAN, time: '' })).toBe('time');
        expect(validateStudyPlan({ ...PLAN, time: '25:00' })).toBe('time');
        expect(validateStudyPlan({ ...PLAN, time: '7:30' })).toBe('time');
    });
    it('rejects an over-long custom cue and an unknown length', () => {
        expect(validateStudyPlan({ ...PLAN, cueText: 'x'.repeat(61) })).toBe('cue_too_long');
        expect(validateStudyPlan({ ...PLAN, minutes: 15 as never })).toBe('minutes');
    });
});

describe('readStudyPlan / serializeStudyPlan', () => {
    it('round-trips through ui_state JSON', () => {
        const json = serializeStudyPlan({ ...PLAN, cue: null, cueText: '  at my desk  ' }, new Date('2026-11-29T10:00:00Z'));
        expect(json).toEqual({ time: '19:30', cue: null, cue_text: 'at my desk', minutes: 20, set_at: '2026-11-29T10:00:00.000Z' });
        expect(readStudyPlan({ study_plan: json })).toEqual({
            time: '19:30', cue: null, cueText: 'at my desk', minutes: 20, setAt: '2026-11-29T10:00:00.000Z',
        });
    });
    it('ignores junk (synced JSON is untrusted)', () => {
        expect(readStudyPlan(null)).toBeNull();
        expect(readStudyPlan({})).toBeNull();
        expect(readStudyPlan({ study_plan: { time: 'soon' } })).toBeNull();
        expect(readStudyPlan({ study_plan: { time: '08:00', cue: 'nope', minutes: 999 } }))
            .toEqual({ time: '08:00', cue: null, cueText: null, minutes: 20, setAt: undefined });
    });
});

describe('mergeReminderTimes', () => {
    it('adds the plan time to an empty schedule', () => {
        expect(mergeReminderTimes([], null, '19:30')).toEqual(['19:30']);
    });
    it('swaps the previous plan time and keeps other reminders, sorted', () => {
        expect(mergeReminderTimes(['09:00', '18:00'], '18:00', '19:30')).toEqual(['09:00', '19:30']);
    });
    it('does not duplicate and respects the 5-reminder cap', () => {
        expect(mergeReminderTimes(['19:30'], null, '19:30')).toEqual(['19:30']);
        const full = ['06:00', '08:00', '10:00', '12:00', '14:00'];
        const merged = mergeReminderTimes(full, null, '19:30');
        expect(merged).toHaveLength(5);
        expect(merged).toContain('19:30');
    });
});

describe('studyPlanProfileUpdates', () => {
    it('writes the time into reminders (turning them on) and the plan into ui_state', () => {
        const profile = { reminder_times: ['09:00'], notifications_enabled: false, ui_state: { tours_seen: { plan: true } } };
        const u = studyPlanProfileUpdates(profile, PLAN, { remind: true }, new Date('2026-11-29T10:00:00Z'));
        expect(u.reminder_times).toEqual(['09:00', '19:30']);
        expect(u.notifications_enabled).toBe(true);
        expect(u.ui_state).toEqual({
            tours_seen: { plan: true },
            study_plan: { time: '19:30', cue: 'library', cue_text: null, minutes: 20, set_at: '2026-11-29T10:00:00.000Z' },
        });
    });
    it('replaces the previous plan time when the plan changes', () => {
        const profile = {
            reminder_times: ['09:00', '19:30'],
            notifications_enabled: true,
            ui_state: { study_plan: { time: '19:30', cue: null, cue_text: null, minutes: 20 } },
        };
        const u = studyPlanProfileUpdates(profile, { ...PLAN, time: '07:15' }, { remind: true });
        expect(u.reminder_times).toEqual(['07:15', '09:00']);
    });
    it('leaves reminders alone when the user opts out', () => {
        const u = studyPlanProfileUpdates({ reminder_times: [], notifications_enabled: false, ui_state: null }, PLAN, { remind: false });
        expect(u).not.toHaveProperty('reminder_times');
        expect(u).not.toHaveProperty('notifications_enabled');
        expect(u.ui_state).toHaveProperty('study_plan');
    });
    it('defaults a new plan to the first existing reminder, else 19:00', () => {
        expect(defaultPlanTime({ reminder_times: ['08:15'] })).toBe('08:15');
        expect(defaultPlanTime({ reminder_times: [] })).toBe('19:00');
        expect(defaultPlanTime(null)).toBe('19:00');
    });
    it('passes only a real cue to the reminder copy', () => {
        expect(planCueFor(PLAN)).toEqual({ cue: 'library', cueText: null });
        expect(planCueFor({ ...PLAN, cue: null })).toBeNull();
        expect(planCueFor(null)).toBeNull();
    });
});

describe('formatPlanSentence (localized)', () => {
    it('English, preset cue', () => {
        const s = formatPlanSentence(PLAN, tFor('en'), 'en-US');
        expect(s).toBe(`When it's ${formatPlanTime('19:30', 'en-US')} at the library, I'll do my SEKEL review (~20 min).`);
        expect(s).toMatch(/7:30\sPM/);
    });
    it('English, custom cue and 45+ minutes', () => {
        const s = formatPlanSentence({ ...PLAN, cue: null, cueText: 'at my desk', minutes: 45 }, tFor('en'), 'en-US');
        expect(s).toMatch(/^When it's 7:30\sPM at my desk, I'll do my SEKEL review \(45\+ min\)\.$/);
    });
    it('English, no cue', () => {
        expect(formatPlanSentence({ ...PLAN, cue: null }, tFor('en'), 'en-US'))
            .toMatch(/^When it's 7:30\sPM, I'll do my SEKEL review \(~20 min\)\.$/);
    });
    it('German uses German words and a 24-hour clock', () => {
        expect(formatPlanSentence(PLAN, tFor('de'), 'de')).toBe('Um 19:30 in der Bibliothek mache ich meine SEKEL-Wiederholung (~20 Min.).');
    });
    it('Chinese', () => {
        expect(formatPlanSentence({ ...PLAN, cue: 'before_bed', minutes: 10 }, tFor('zh'), 'zh'))
            .toBe('每天 19:30，睡前，我会进行 SEKEL 复习（约 10 分钟）。');
    });
});
