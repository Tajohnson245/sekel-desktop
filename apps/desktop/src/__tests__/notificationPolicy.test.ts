import { describe, it, expect } from 'vitest';
import {
    INITIAL_REMINDER_STATE,
    decideReminder,
    evaluateEngagement,
    isSessionActive,
    pickVariant,
    recordSent,
    rememberVariant,
    tierFor,
    SESSION_STALE_MS,
    type ReminderState,
} from '../lib/notificationPolicy';
import { setMainLanguage, tMain, normalizeLanguage } from '../main/i18nMain';
import en from '../locales/en/translation.json';

const at = (iso: string) => new Date(iso);
const base: ReminderState = { ...INITIAL_REMINDER_STATE };

describe('pickVariant', () => {
    it('never returns one of the last two used', () => {
        for (let i = 0; i < 200; i++) {
            const v = pickVariant(6, [4, 1], Math.random);
            expect([0, 2, 3, 5]).toContain(v);
        }
    });

    it('only looks at the last two entries', () => {
        // 0 was used three picks ago → allowed again.
        const seen = new Set<number>();
        for (let i = 0; i < 300; i++) seen.add(pickVariant(3, [0, 1, 2], Math.random));
        expect([...seen]).toEqual([0]);
    });

    it('rotating through history never repeats within a window of 3', () => {
        let state = base;
        const picks: number[] = [];
        for (let i = 0; i < 50; i++) {
            const v = pickVariant(5, state.recentVariants.due ?? []);
            picks.push(v);
            state = rememberVariant(state, 'due', v);
        }
        for (let i = 2; i < picks.length; i++) {
            expect(picks[i]).not.toBe(picks[i - 1]);
            expect(picks[i]).not.toBe(picks[i - 2]);
        }
    });

    it('degenerate pools fall back gracefully', () => {
        expect(pickVariant(1, [0, 0])).toBe(0);
        expect(pickVariant(2, [0, 1])).toBe(0); // least recent
    });
});

describe('back-off tiers', () => {
    it('normal → daily after 3 ignored → weekly after 7', () => {
        expect(tierFor(0)).toBe('normal');
        expect(tierFor(2)).toBe('normal');
        expect(tierFor(3)).toBe('daily');
        expect(tierFor(6)).toBe('daily');
        expect(tierFor(7)).toBe('weekly');
    });

    it('a reminder with no study inside the window counts as ignored', () => {
        const sent = recordSent(base, at('2026-11-29T09:00:00Z'), 'due', 0);
        const tooEarly = evaluateEngagement(sent, at('2026-11-29T12:00:00Z'), null);
        expect(tooEarly.ignoredCount).toBe(0);
        expect(tooEarly.pendingSince).not.toBeNull();
        const judged = evaluateEngagement(sent, at('2026-11-29T13:00:00Z'), null);
        expect(judged.ignoredCount).toBe(1);
        expect(judged.pendingSince).toBeNull();
    });

    it('studying after a reminder resets the counter', () => {
        const ignored: ReminderState = { ...base, ignoredCount: 8 };
        const sent = recordSent(ignored, at('2026-11-29T09:00:00Z'), 'digest', 0);
        const r = evaluateEngagement(sent, at('2026-11-29T20:00:00Z'), '2026-11-29T10:30:00Z');
        expect(r.ignoredCount).toBe(0);
    });

    it('study that predates the reminder does not reset', () => {
        const sent = recordSent({ ...base, ignoredCount: 4 }, at('2026-11-29T09:00:00Z'), 'due', 0);
        const r = evaluateEngagement(sent, at('2026-11-29T14:00:00Z'), '2026-11-28T22:00:00Z');
        expect(r.ignoredCount).toBe(5);
    });

    it('full sequence: 3 ignored → 1/day, 7 ignored → weekly digest, study resets', () => {
        let state = base;
        const slots = ['09:00', '18:00'];
        const sent: string[] = [];
        // A month of two reminder slots per day; the user never studies.
        for (let day = 1; day <= 30; day++) {
            for (const slot of slots) {
                const now = at(`2026-11-${String(day).padStart(2, '0')}T${slot}:00Z`);
                state = evaluateEngagement(state, now, null);
                const decision = decideReminder({
                    state, now, dueCount: 10, sessionActive: false, streakPending: false,
                    localDay: (x) => x.toISOString().slice(0, 10),
                });
                if (decision.send && decision.type) {
                    sent.push(`${now.toISOString().slice(0, 16)}:${decision.type}:${decision.tier}`);
                    state = recordSent(state, now, decision.type, 0);
                }
            }
        }
        // First three reminders go out at normal cadence (both slots).
        expect(sent.slice(0, 3).map(s => s.split(':').slice(-1)[0])).toEqual(['normal', 'normal', 'normal']);
        // Then at most one per day while in the daily tier.
        const dailyDays = sent.filter(s => s.endsWith(':daily')).map(s => s.slice(0, 10));
        expect(new Set(dailyDays).size).toBe(dailyDays.length);
        expect(dailyDays.length).toBe(4); // ignored 3..6
        // Then weekly digests, ≥ 7 days apart.
        const weekly = sent.filter(s => s.includes(':digest:weekly')).map(s => Date.parse(s.slice(0, 16) + 'Z'));
        expect(weekly.length).toBeGreaterThanOrEqual(2);
        for (let i = 1; i < weekly.length; i++) expect(weekly[i] - weekly[i - 1]).toBeGreaterThanOrEqual(7 * 86_400_000);

        // One study resets to normal cadence.
        const now = at('2026-12-01T09:00:00Z');
        const reset = evaluateEngagement(state, now, '2026-11-30T23:00:00Z');
        expect(reset.ignoredCount).toBe(0);
        expect(decideReminder({ state: reset, now, dueCount: 3, sessionActive: false, streakPending: false }).tier).toBe('normal');
    });
});

describe('decideReminder', () => {
    const now = at('2026-11-29T09:00:00Z');

    it('suppresses while a study session is open', () => {
        const r = decideReminder({ state: base, now, dueCount: 5, sessionActive: true, streakPending: false });
        expect(r).toMatchObject({ send: false, reason: 'session_active' });
    });

    it('skips when nothing is due', () => {
        expect(decideReminder({ state: base, now, dueCount: 0, sessionActive: false, streakPending: true }).reason).toBe('nothing_due');
    });

    it('uses streak copy only for a live, pending streak', () => {
        expect(decideReminder({ state: base, now, dueCount: 5, sessionActive: false, streakPending: true }).type).toBe('streak');
        expect(decideReminder({ state: base, now, dueCount: 5, sessionActive: false, streakPending: false }).type).toBe('due');
    });

    it('session flag goes stale after the cap', () => {
        expect(isSessionActive(null, 0)).toBe(false);
        expect(isSessionActive(1000, 1000 + 60_000)).toBe(true);
        expect(isSessionActive(1000, 1000 + SESSION_STALE_MS)).toBe(false);
    });
});

describe('localized notification copy (main-process i18n)', () => {
    const pools = { due: 6, streak: 6, digest: 5, celebrate: 5 } as const;
    type Tree = { [k: string]: string | Tree };
    const notif = (en as unknown as Tree).notifications as Tree;

    it('every variant exists in en with title + plural body', () => {
        for (const [type, count] of Object.entries(pools)) {
            const pool = notif[type] as Tree;
            for (let i = 0; i < count; i++) {
                expect(pool[`v${i}_title`], `${type} v${i}_title`).toBeTypeOf('string');
                expect(pool[`v${i}_body_one`], `${type} v${i}_body_one`).toBeTypeOf('string');
                expect(pool[`v${i}_body_other`], `${type} v${i}_body_other`).toBeTypeOf('string');
            }
        }
    });

    it('renders in the language the renderer reports, with plurals', () => {
        setMainLanguage('de-DE');
        expect(tMain('notifications.due.v0_body', { count: 1 })).toBe('1 Karte ist bereit zur Wiederholung.');
        expect(tMain('notifications.due.v0_body', { count: 4 })).toBe('4 Karten sind bereit zur Wiederholung.');
        setMainLanguage('zh');
        expect(tMain('notifications.due.v3_body', { count: 3 })).toBe('今天有 3 张卡片到期。');
        setMainLanguage('xx');
        expect(tMain('notifications.due.v0_title')).toBe('Cards are ready');
        expect(normalizeLanguage('fr_CA')).toBe('fr');
    });

    it('no reminder copy mentions losing or breaking a streak', () => {
        const banned = /\b(lose|lost|losing|break|broke|broken|miss(ed)?)\b/i;
        for (const lng of ['en', 'de', 'es', 'fr', 'zh']) {
            setMainLanguage(lng);
            for (const [type, count] of Object.entries(pools)) {
                for (let i = 0; i < count; i++) {
                    for (const n of [1, 5]) {
                        const text = `${tMain(`notifications.${type}.v${i}_title`)} ${tMain(`notifications.${type}.v${i}_body`, { count: n })}`;
                        expect(text, `${lng} ${type} v${i}`).not.toMatch(banned);
                        expect(text).not.toContain('notifications.');
                    }
                }
            }
        }
        setMainLanguage('en');
    });
});
