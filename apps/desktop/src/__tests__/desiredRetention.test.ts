import { describe, it, expect, afterEach, vi } from 'vitest';

// SEKEL-163: the desired-retention setting reaches the scheduler.

vi.mock('../lib/uiState', () => ({
    getUiValue: vi.fn(() => undefined),
    setUiValue: vi.fn(),
    readLocal: vi.fn(() => null),
    writeLocal: vi.fn(),
}));
vi.mock('../stores/profileStore', async () => {
    const { create } = await import('zustand');
    return { useProfileStore: create(() => ({ profile: null })) };
});

import {
    clampTargetRetention,
    getDesiredRetention,
    getSchedulingOptions,
    setDesiredRetention,
    DEFAULT_TARGET_RETENTION,
} from '../lib/fsrs';
import { useUiPrefsStore } from '../stores/uiPrefsStore';
import { setUiValue } from '../lib/uiState';
import { useProfileStore } from '../stores/profileStore';
import type { Card } from '../lib/types';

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

afterEach(() => {
    setDesiredRetention(DEFAULT_TARGET_RETENTION);
});

describe('clampTargetRetention', () => {
    it('keeps the value inside 0.80–0.95 in 0.01 steps and falls back to 0.90', () => {
        expect(clampTargetRetention(0.5)).toBe(0.8);
        expect(clampTargetRetention(0.99)).toBe(0.95);
        expect(clampTargetRetention(0.923)).toBe(0.92);
        expect(clampTargetRetention(Number.NaN)).toBe(0.9);
        expect(clampTargetRetention('x')).toBe(0.9);
        expect(clampTargetRetention(undefined)).toBe(0.9);
    });
});

describe('setDesiredRetention', () => {
    it('changes the intervals the scheduler picks: higher target, shorter Good interval', () => {
        setDesiredRetention(0.8);
        const low = getSchedulingOptions(reviewCard()).good.scheduled_days ?? 0;
        setDesiredRetention(0.95);
        const high = getSchedulingOptions(reviewCard()).good.scheduled_days ?? 0;
        expect(getDesiredRetention()).toBe(0.95);
        expect(high).toBeLessThan(low);
    });
});

describe('uiPrefsStore.desiredRetention', () => {
    it('defaults to 0.90 and pushes changes into the scheduler and ui_state', () => {
        expect(useUiPrefsStore.getState().desiredRetention).toBe(0.9);
        useUiPrefsStore.getState().setDesiredRetention(0.93);
        expect(useUiPrefsStore.getState().desiredRetention).toBe(0.93);
        expect(getDesiredRetention()).toBe(0.93);
        expect(setUiValue).toHaveBeenCalledWith('desired_retention', undefined, 0.93);
    });

    it('adopts the value synced from another device', async () => {
        const { getUiValue } = await import('../lib/uiState');
        vi.mocked(getUiValue).mockImplementation((section: string) => (section === 'desired_retention' ? 0.85 : undefined));
        useProfileStore.setState({ profile: { id: 'u' } as never });
        expect(useUiPrefsStore.getState().desiredRetention).toBe(0.85);
        expect(getDesiredRetention()).toBe(0.85);
    });
});
