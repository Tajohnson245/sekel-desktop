import { describe, it, expect } from 'vitest';
import en from '../locales/en/translation.json';
import {
    FEATURE_TOUR_STEP_IDS,
    FIRST_RUN_STEP_IDS,
    MAX_FIRST_RUN_STEPS,
    TOUR_STEPS,
    isStepAvailable,
    visibleStepIdsFor,
    type TourContext,
} from '../components/Onboarding/tourSteps';

// SEKEL-166: the first-run tour is at most three steps (NN/g: users who
// skipped tutorials did as well or better); feature-unlock tours stay.

const base: TourContext = {
    hasDecks: false,
    hasActivePlan: false,
    hasIntelligence: false,
    hasExamReadiness: false,
    hasSystemCoverage: false,
};
const everything: TourContext = { hasDecks: true, hasActivePlan: true, hasIntelligence: true, hasExamReadiness: true, hasSystemCoverage: true };

describe('first-run tour', () => {
    it('is at most three steps for any data', () => {
        expect(MAX_FIRST_RUN_STEPS).toBe(3);
        for (const ctx of [base, everything, { ...base, hasDecks: true }]) {
            expect(visibleStepIdsFor(ctx).length).toBeLessThanOrEqual(3);
        }
    });

    it('with decks: start today\'s review, create/import cards, Ctrl+K', () => {
        expect(visibleStepIdsFor({ ...base, hasDecks: true })).toEqual(['today-cta', 'create-cards', 'command-palette']);
    });

    it('without decks: the get-started actions take the first slot', () => {
        expect(visibleStepIdsFor(base)).toEqual(['get-started', 'create-cards', 'command-palette']);
    });

    it('never includes feature-tour steps', () => {
        const ids = visibleStepIdsFor(everything);
        for (const id of [...FEATURE_TOUR_STEP_IDS.plan, ...FEATURE_TOUR_STEP_IDS.intelligence]) {
            expect(ids).not.toContain(id);
        }
    });
});

describe('feature unlock tours', () => {
    it('keep their steps, gated by preconditions', () => {
        expect(FEATURE_TOUR_STEP_IDS.plan.every((id) => isStepAvailable(id, everything))).toBe(true);
        expect(isStepAvailable('plan-targets', base)).toBe(false);
        expect(isStepAvailable('dashboard-intelligence', { ...base, hasIntelligence: true })).toBe(true);
        expect(isStepAvailable('no-such-step', everything)).toBe(false);
    });
});

describe('step copy', () => {
    it('every step has an English title and body', () => {
        const steps = (en as { onboarding: { steps: Record<string, { title?: string; body?: string }> } }).onboarding.steps;
        for (const s of TOUR_STEPS) {
            expect(steps[s.id]?.title, s.id).toBeTruthy();
            expect(steps[s.id]?.body, s.id).toBeTruthy();
        }
        // and no orphaned copy for removed steps
        expect(Object.keys(steps).sort()).toEqual(TOUR_STEPS.map((s) => s.id).sort());
        expect(FIRST_RUN_STEP_IDS.every((id) => TOUR_STEPS.some((s) => s.id === id))).toBe(true);
    });
});
