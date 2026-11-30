export type TourStepRoute =
    | { kind: 'dashboard' }
    | { kind: 'documents' }
    | { kind: 'plan' }
    | { kind: 'decks' }
    | { kind: 'imageOcclusion' }
    | { kind: 'drafts' }
    | { kind: 'statistics' }
    | { kind: 'profile'; tab?: string };

/**
 * Snapshot of the user's data used to decide which tour steps are relevant.
 * Steps that depend on data the user doesn't yet have are filtered out at
 * tour-start time so we don't spotlight empty regions of the UI.
 */
export interface TourContext {
    hasDecks: boolean;
    hasActivePlan: boolean;
    hasIntelligence: boolean;
    /** True when the dashboard's Exam Readiness section actually renders:
     *  user has an exam date, classifications exist, and at least one
     *  system has data. */
    hasExamReadiness: boolean;
    /** True when the active plan's snapshot has at least one system covered —
     *  i.e. the user has classified cards. Without it the System Coverage
     *  card on /plan never renders. */
    hasSystemCoverage: boolean;
}

/**
 * Step definition. Title and body live in the i18n files at
 * `onboarding.steps.<id>.{title,body}` — keep step IDs in sync.
 */
export interface TourStep {
    id: string;
    route: TourStepRoute;
    targetSelector?: string;
    /** Return false to omit this step (e.g., feature has no data yet). */
    precondition?: (ctx: TourContext) => boolean;
}

/**
 * Every spotlight step. The first-run tour uses only FIRST_RUN_STEP_IDS; the
 * rest belong to the per-feature unlock tours (FEATURE_TOUR_STEP_IDS).
 */
export const TOUR_STEPS: TourStep[] = [
    // ── First run (SEKEL-166): three steps to a first review ────────────────
    {
        id: 'today-cta',
        route: { kind: 'dashboard' },
        targetSelector: '[data-tour-id="today-cta"]',
        precondition: (c) => c.hasDecks,
    },
    {
        // No decks yet: point at the empty state's import / generate / sample actions.
        id: 'get-started',
        route: { kind: 'dashboard' },
        targetSelector: '[data-tour-id="get-started"]',
        precondition: (c) => !c.hasDecks,
    },
    {
        id: 'create-cards',
        route: { kind: 'decks' },
        targetSelector: '[data-tour-id="decks-create-actions"]',
    },
    {
        id: 'command-palette',
        route: { kind: 'dashboard' },
        targetSelector: '[data-tour-id="sidebar-palette"]',
    },

    // ── Feature unlock tours ────────────────────────────────────────────────
    {
        id: 'dashboard-intelligence',
        route: { kind: 'dashboard' },
        targetSelector: '[data-tour-id="dashboard-intelligence"]',
        precondition: (c) => c.hasIntelligence,
    },
    {
        id: 'plan-targets',
        route: { kind: 'plan' },
        targetSelector: '[data-tour-id="plan-targets"]',
        precondition: (c) => c.hasActivePlan,
    },
    {
        id: 'plan-activity',
        route: { kind: 'plan' },
        targetSelector: '[data-tour-id="plan-activity"]',
        precondition: (c) => c.hasActivePlan,
    },
    {
        id: 'plan-weekly-workload',
        route: { kind: 'plan' },
        targetSelector: '[data-tour-id="plan-weekly-workload"]',
        precondition: (c) => c.hasActivePlan,
    },
    {
        id: 'plan-system-coverage',
        route: { kind: 'plan' },
        targetSelector: '[data-tour-id="plan-system-coverage"]',
        precondition: (c) => c.hasSystemCoverage,
    },
];

/**
 * The first-run tour (SEKEL-166). NN/g found users who skipped tutorials did
 * as well or better (94% vs 91% task success), so the tour is cut to the three
 * things that get someone to a first review: start today's review (or, with
 * no decks, the get-started actions), create / import cards, and Ctrl+K.
 * Everything else is discovered in place or by its feature-unlock tour.
 */
export const FIRST_RUN_STEP_IDS = ['today-cta', 'get-started', 'create-cards', 'command-palette'] as const;
export const MAX_FIRST_RUN_STEPS = 3;

export function findStep(id: string): TourStep | undefined {
    return TOUR_STEPS.find((s) => s.id === id);
}

/** Whether a step's precondition passes for this data. */
export function isStepAvailable(id: string, ctx: TourContext): boolean {
    const step = findStep(id);
    return !!step && (!step.precondition || step.precondition(ctx));
}

/** The first-run tour's steps for this user's data (at most MAX_FIRST_RUN_STEPS). */
export function visibleStepIdsFor(ctx: TourContext): string[] {
    return FIRST_RUN_STEP_IDS.filter((id) => isStepAvailable(id, ctx)).slice(0, MAX_FIRST_RUN_STEPS);
}

/**
 * Steps that make up each feature-unlock mini-tour, in order. The auto-trigger
 * (FeatureUnlockTours) filters these against the current preconditions so only
 * renderable steps are shown (e.g. plan-system-coverage needs classified cards).
 */
export const FEATURE_TOUR_STEP_IDS: Record<'intelligence' | 'plan', string[]> = {
    intelligence: ['dashboard-intelligence'],
    plan: ['plan-targets', 'plan-activity', 'plan-weekly-workload', 'plan-system-coverage'],
};
