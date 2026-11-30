import { create } from 'zustand';
import { useProfileStore } from './profileStore';
import { getUiValue, readLocal, setUiValue, writeLocal } from '../lib/uiState';
import { clampTargetRetention, DEFAULT_TARGET_RETENTION, setDesiredRetention, setPersonalizedWeights } from '../lib/fsrs';
import { parsePersonalized, type PersonalizedFsrs } from '../lib/fsrsPersonalization';
import { normalizeBreakInterval, type BreakInterval } from '../lib/focusSession';

/**
 * Display preferences. They follow the user between computers through
 * user_profiles.ui_state (lib/uiState.ts); localStorage keeps them available
 * before the profile loads and offline.
 */
const MINIMAL_STUDY_VIEW_KEY = 'sekel-minimal-study-view';
const SPACE_GRADES_GOOD_KEY = 'sekel-space-grades-good';
const DESIRED_RETENTION_KEY = 'sekel-desired-retention';
const BREAK_INTERVAL_KEY = 'sekel-break-interval';
const ASK_CONFIDENCE_KEY = 'sekel-ask-confidence';
const FSRS_PARAMS_KEY = 'sekel-fsrs-params';
const EXPLAIN_AFTER_MISS_KEY = 'sekel-explain-after-miss';

/**
 * Desired retention lives in user_profiles.ui_state.desired_retention (no new
 * column — SEKEL-163), mirrored in localStorage. Pushed into lib/fsrs so every
 * scheduling call uses it.
 */
function initialRetention(): number {
    const raw = readLocal(DESIRED_RETENTION_KEY);
    const value = raw === null ? DEFAULT_TARGET_RETENTION : clampTargetRetention(Number(raw));
    return setDesiredRetention(value);
}

/**
 * Personalized FSRS parameters (SEKEL-170) live in
 * user_profiles.ui_state.fsrs_params (synced JSON, no new column), mirrored in
 * localStorage. Applied to the renderer's scheduler and mirrored to the main
 * process (its retrievability stats).
 */
function applyPersonalized(value: PersonalizedFsrs | null): void {
    setPersonalizedWeights(value?.w ?? null);
    try {
        void window.electronAPI?.fsrs?.setActiveWeights(value?.w ?? null)?.catch(() => { /* main not ready */ });
    } catch { /* no preload (tests) */ }
}

function initialPersonalized(): PersonalizedFsrs | null {
    const raw = readLocal(FSRS_PARAMS_KEY);
    let value: PersonalizedFsrs | null = null;
    try { value = raw ? parsePersonalized(JSON.parse(raw)) : null; } catch { value = null; }
    applyPersonalized(value);
    return value;
}

function samePersonalized(a: PersonalizedFsrs | null, b: PersonalizedFsrs | null): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

interface UiPrefsState {
    /** Hide the study session chrome (footer stats + shortcut hints + the
     *  top-right timer/status chips) for a distraction-free view. */
    minimalStudyView: boolean;
    setMinimalStudyView: (value: boolean) => void;
    /** Space reveals the answer, and a second Space grades the card Good
     *  (Anki parity). Off: Space toggles the answer. Default on. */
    spaceGradesGood: boolean;
    setSpaceGradesGood: (value: boolean) => void;
    /** FSRS desired retention, 0.80–0.95 (default 0.90). Future intervals only. */
    desiredRetention: number;
    setDesiredRetention: (value: number) => void;
    /** Suggest a break every N minutes of active study (SEKEL-167); 0 = off. Default 25. */
    breakIntervalMinutes: BreakInterval;
    setBreakIntervalMinutes: (value: BreakInterval) => void;
    /** Ask "Sure / Unsure" before the answer is revealed (SEKEL-168). Default off. */
    askConfidence: boolean;
    setAskConfidence: (value: boolean) => void;
    /** After an Again, hold the answer and offer "Why?" (SEKEL-171). Default on. */
    explainAfterMiss: boolean;
    setExplainAfterMiss: (value: boolean) => void;
    /** Personalized FSRS-6 parameters (SEKEL-170); null = the defaults. */
    personalizedFsrs: PersonalizedFsrs | null;
    setPersonalizedFsrs: (value: PersonalizedFsrs | null) => void;
}

export const useUiPrefsStore = create<UiPrefsState>((set) => ({
    minimalStudyView: readLocal(MINIMAL_STUDY_VIEW_KEY) === '1',
    setMinimalStudyView: (value) => {
        writeLocal(MINIMAL_STUDY_VIEW_KEY, value ? '1' : '0');
        setUiValue('minimal_study_view', undefined, value);
        set({ minimalStudyView: value });
    },
    spaceGradesGood: readLocal(SPACE_GRADES_GOOD_KEY) !== '0',
    setSpaceGradesGood: (value) => {
        writeLocal(SPACE_GRADES_GOOD_KEY, value ? '1' : '0');
        setUiValue('space_grades_good', undefined, value);
        set({ spaceGradesGood: value });
    },
    desiredRetention: initialRetention(),
    setDesiredRetention: (value) => {
        const next = setDesiredRetention(value);
        writeLocal(DESIRED_RETENTION_KEY, String(next));
        setUiValue('desired_retention', undefined, next);
        set({ desiredRetention: next });
    },
    breakIntervalMinutes: (() => {
        const raw = readLocal(BREAK_INTERVAL_KEY);
        return normalizeBreakInterval(raw === null ? undefined : raw);
    })(),
    setBreakIntervalMinutes: (value) => {
        const next = normalizeBreakInterval(value);
        writeLocal(BREAK_INTERVAL_KEY, String(next));
        setUiValue('break_interval_minutes', undefined, next);
        set({ breakIntervalMinutes: next });
    },
    askConfidence: readLocal(ASK_CONFIDENCE_KEY) === '1',
    setAskConfidence: (value) => {
        writeLocal(ASK_CONFIDENCE_KEY, value ? '1' : '0');
        setUiValue('ask_confidence', undefined, value);
        set({ askConfidence: value });
    },
    explainAfterMiss: readLocal(EXPLAIN_AFTER_MISS_KEY) !== '0',
    setExplainAfterMiss: (value) => {
        writeLocal(EXPLAIN_AFTER_MISS_KEY, value ? '1' : '0');
        setUiValue('explain_after_miss', undefined, value);
        set({ explainAfterMiss: value });
    },
    personalizedFsrs: initialPersonalized(),
    setPersonalizedFsrs: (value) => {
        const next = value ? parsePersonalized(value) : null;
        applyPersonalized(next);
        writeLocal(FSRS_PARAMS_KEY, next ? JSON.stringify(next) : '');
        // Reset removes the key (undefined drops out of the saved JSON).
        setUiValue('fsrs_params', undefined, next ?? undefined);
        set({ personalizedFsrs: next });
    },
}));

// When the profile loads (or another device changed it), adopt its values.
useProfileStore.subscribe((state, prev) => {
    if (state.profile === prev.profile) return;
    const current = useUiPrefsStore.getState();
    const minimal = getUiValue('minimal_study_view');
    if (typeof minimal === 'boolean' && minimal !== current.minimalStudyView) {
        writeLocal(MINIMAL_STUDY_VIEW_KEY, minimal ? '1' : '0');
        useUiPrefsStore.setState({ minimalStudyView: minimal });
    }
    const spaceGood = getUiValue('space_grades_good');
    if (typeof spaceGood === 'boolean' && spaceGood !== current.spaceGradesGood) {
        writeLocal(SPACE_GRADES_GOOD_KEY, spaceGood ? '1' : '0');
        useUiPrefsStore.setState({ spaceGradesGood: spaceGood });
    }
    const askConfidence = getUiValue('ask_confidence');
    if (typeof askConfidence === 'boolean' && askConfidence !== current.askConfidence) {
        writeLocal(ASK_CONFIDENCE_KEY, askConfidence ? '1' : '0');
        useUiPrefsStore.setState({ askConfidence });
    }
    const explainAfterMiss = getUiValue('explain_after_miss');
    if (typeof explainAfterMiss === 'boolean' && explainAfterMiss !== current.explainAfterMiss) {
        writeLocal(EXPLAIN_AFTER_MISS_KEY, explainAfterMiss ? '1' : '0');
        useUiPrefsStore.setState({ explainAfterMiss });
    }
    const retention = getUiValue('desired_retention');
    if (typeof retention === 'number') {
        const next = setDesiredRetention(retention);
        if (next !== current.desiredRetention) {
            writeLocal(DESIRED_RETENTION_KEY, String(next));
            useUiPrefsStore.setState({ desiredRetention: next });
        }
    }
    // Personalized FSRS parameters: the profile is the source of truth once
    // it has loaded with a ui_state — including "none" (reset on another device).
    const uiState = (state.profile as { ui_state?: unknown } | null)?.ui_state;
    if (uiState && typeof uiState === 'object') {
        const params = parsePersonalized(getUiValue('fsrs_params'));
        if (!samePersonalized(params, current.personalizedFsrs)) {
            applyPersonalized(params);
            writeLocal(FSRS_PARAMS_KEY, params ? JSON.stringify(params) : '');
            useUiPrefsStore.setState({ personalizedFsrs: params });
        }
    }
    const breakInterval = getUiValue('break_interval_minutes');
    if (typeof breakInterval === 'number') {
        const next = normalizeBreakInterval(breakInterval);
        if (next !== current.breakIntervalMinutes) {
            writeLocal(BREAK_INTERVAL_KEY, String(next));
            useUiPrefsStore.setState({ breakIntervalMinutes: next });
        }
    }
});
