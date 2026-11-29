import { create } from 'zustand';
import { useProfileStore } from './profileStore';
import { getUiValue, readLocal, setUiValue, writeLocal } from '../lib/uiState';

/**
 * Display preferences. They follow the user between computers through
 * user_profiles.ui_state (lib/uiState.ts); localStorage keeps them available
 * before the profile loads and offline.
 */
const MINIMAL_STUDY_VIEW_KEY = 'sekel-minimal-study-view';
const SPACE_GRADES_GOOD_KEY = 'sekel-space-grades-good';

interface UiPrefsState {
    /** Hide the study session chrome (footer stats + shortcut hints + the
     *  top-right timer/status chips) for a distraction-free view. */
    minimalStudyView: boolean;
    setMinimalStudyView: (value: boolean) => void;
    /** Space reveals the answer, and a second Space grades the card Good
     *  (Anki parity). Off: Space toggles the answer. Default on. */
    spaceGradesGood: boolean;
    setSpaceGradesGood: (value: boolean) => void;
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
});
