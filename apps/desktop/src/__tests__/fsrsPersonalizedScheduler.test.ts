import { describe, it, expect, afterEach, vi } from 'vitest';
import { default_w } from 'ts-fsrs';

// SEKEL-170: personalized weights reach the scheduler, the workload preview
// and the synced ui_state.

vi.mock('../lib/uiState', () => ({
    getUiValue: vi.fn((section: string) => (globalThis as { __ui?: Record<string, unknown> }).__ui?.[section]),
    setUiValue: vi.fn(),
    readLocal: vi.fn(() => null),
    writeLocal: vi.fn(),
}));
vi.mock('../stores/profileStore', async () => {
    const { create } = await import('zustand');
    return { useProfileStore: create(() => ({ profile: null })) };
});

import {
    createScheduler,
    getPersonalizedWeights,
    getSchedulingOptions,
    getRetrievability,
    setPersonalizedWeights,
} from '../lib/fsrs';
import { simulateWorkload } from '../lib/workloadSim';
import { useUiPrefsStore } from '../stores/uiPrefsStore';
import { useProfileStore } from '../stores/profileStore';
import { setUiValue } from '../lib/uiState';
import type { PersonalizedFsrs } from '../lib/fsrsPersonalization';
import type { Card } from '../lib/types';
import { trueWeights } from './helpers/fsrsSim';

function reviewCard(): Card {
    const now = Date.now();
    return {
        id: 'c', user_id: 'u', anki_id: null, ease_factor: null, note_id: 'n', template_index: 0,
        state: 'review', due: new Date(now).toISOString(), stability: 20, difficulty: 5,
        elapsed_days: 20, scheduled_days: 20, reps: 5, lapses: 0,
        last_review: new Date(now - 20 * 86_400_000).toISOString(),
        created_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
    } as Card;
}

function newCard(): Card {
    return { ...reviewCard(), state: 'new', stability: 0, difficulty: 0, reps: 0, elapsed_days: 0, scheduled_days: 0, last_review: null } as Card;
}

const saved = (w: number[]): PersonalizedFsrs => ({
    version: 1, w, created_at: '2026-11-01T00:00:00.000Z', review_count: 900, card_count: 120,
    metrics: { default: { log_loss: 0.41, rmse_bins: 0.09 }, personalized: { log_loss: 0.37, rmse_bins: 0.05 }, holdout_reviews: 160 },
});

afterEach(() => {
    setPersonalizedWeights(null);
    useUiPrefsStore.setState({ personalizedFsrs: null });
    vi.mocked(setUiValue).mockClear();
});

describe('scheduler wiring', () => {
    it('schedules with personalized weights, and back with the defaults', () => {
        const defaults = getSchedulingOptions(newCard()).good.stability ?? 0;
        expect(setPersonalizedWeights(trueWeights())).toBe(true);
        expect(getPersonalizedWeights()).toEqual(trueWeights());
        const personal = getSchedulingOptions(newCard()).good.stability;
        // The simulated learner's initial stability for Good is 0.4x the default.
        expect(personal).toBeCloseTo(trueWeights()[2], 3);
        expect(personal).not.toBeCloseTo(defaults, 3);
        // A steeper forgetting curve (decay 0.35): same 90% at t = S, lower recall well past it.
        const overdue = { ...reviewCard(), last_review: new Date(Date.now() - 60 * 86_400_000).toISOString() } as Card;
        const rPersonal = getRetrievability(overdue);
        setPersonalizedWeights(null);
        expect(getRetrievability(overdue)).toBeGreaterThan(rPersonal + 0.01);
        expect(getSchedulingOptions(newCard()).good.stability).toBeCloseTo(defaults, 6);
    });

    it('ignores malformed weights', () => {
        expect(setPersonalizedWeights([1, 2, 3])).toBe(false);
        expect(setPersonalizedWeights([...default_w.slice(0, 20), Number.NaN])).toBe(false);
        expect(getPersonalizedWeights()).toBeNull();
    });

    it('createScheduler: omitted w follows the personalized weights, null forces the defaults', () => {
        setPersonalizedWeights(trueWeights());
        expect(createScheduler(0.9).parameters.w[2]).toBeCloseTo(trueWeights()[2], 6);
        expect(createScheduler(0.9, { w: null }).parameters.w[2]).toBeCloseTo(default_w[2], 6);
    });

    it('the workload preview simulates with the weights it is given', () => {
        const cards = Array.from({ length: 40 }, (_, i) => ({
            state: 'review' as const, due: new Date(Date.now() + (i % 10) * 86_400_000).toISOString(),
            stability: 5 + (i % 7), difficulty: 5, elapsed_days: 5, scheduled_days: 5, reps: 4, lapses: 0,
            last_review: new Date(Date.now() - 5 * 86_400_000).toISOString(), learning_steps: 0,
        }));
        const input = { cards, newAvailable: 50, newPerDay: 5, days: 30, now: new Date() };
        const def = simulateWorkload({ ...input, w: null }, 0.9);
        const personal = simulateWorkload({ ...input, w: trueWeights() }, 0.9);
        // A learner who forgets faster needs more reviews for the same target.
        expect(personal.totalReviews).toBeGreaterThan(def.totalReviews);
    });
});

describe('uiPrefsStore.personalizedFsrs', () => {
    it('saving adopts the weights and writes ui_state.fsrs_params; reset removes the key', () => {
        useUiPrefsStore.getState().setPersonalizedFsrs(saved(trueWeights()));
        expect(useUiPrefsStore.getState().personalizedFsrs?.review_count).toBe(900);
        expect(getPersonalizedWeights()).toEqual(trueWeights());
        expect(setUiValue).toHaveBeenLastCalledWith('fsrs_params', undefined, expect.objectContaining({ version: 1, w: trueWeights() }));

        useUiPrefsStore.getState().setPersonalizedFsrs(null);
        expect(getPersonalizedWeights()).toBeNull();
        expect(useUiPrefsStore.getState().personalizedFsrs).toBeNull();
        expect(setUiValue).toHaveBeenLastCalledWith('fsrs_params', undefined, undefined);
    });

    it('follows the synced profile, including a reset on another device', () => {
        const g = globalThis as { __ui?: Record<string, unknown> };
        g.__ui = { fsrs_params: saved(trueWeights()) };
        useProfileStore.setState({ profile: { id: 'u', ui_state: g.__ui } as never });
        expect(useUiPrefsStore.getState().personalizedFsrs?.w).toEqual(trueWeights());
        expect(getPersonalizedWeights()).toEqual(trueWeights());

        g.__ui = {};
        useProfileStore.setState({ profile: { id: 'u', ui_state: g.__ui } as never });
        expect(useUiPrefsStore.getState().personalizedFsrs).toBeNull();
        expect(getPersonalizedWeights()).toBeNull();
        delete g.__ui;
    });
});
