import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
    createActiveClock, noteInput, pauseClock, resumeClock, tickClock, type ActiveClock,
} from '../lib/focusSession';

const INPUT_EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel'] as const;

export interface ActiveStudyClock {
    /** Active study time so far (idle stretches and breaks excluded). */
    getActiveMs: () => number;
    pause: () => void;
    resume: () => void;
    /** Start over at zero (a new session in the same player). */
    reset: () => void;
}

/**
 * Active study time for the session (SEKEL-167). Any key press, click, pointer
 * move or scroll counts as presence; a stretch with no input for over a minute
 * stops counting, and a break pauses the clock. Read on demand — it never
 * re-renders on its own.
 */
export function useActiveStudyClock(): ActiveStudyClock {
    const clockRef = useRef<ActiveClock>(createActiveClock(Date.now()));

    useEffect(() => {
        const onInput = () => { clockRef.current = noteInput(clockRef.current, Date.now()); };
        for (const ev of INPUT_EVENTS) window.addEventListener(ev, onInput, { capture: true, passive: true });
        return () => {
            for (const ev of INPUT_EVENTS) window.removeEventListener(ev, onInput, { capture: true });
        };
    }, []);

    const getActiveMs = useCallback(() => {
        clockRef.current = tickClock(clockRef.current, Date.now());
        return clockRef.current.activeMs;
    }, []);
    const pause = useCallback(() => { clockRef.current = pauseClock(clockRef.current, Date.now()); }, []);
    const resume = useCallback(() => { clockRef.current = resumeClock(clockRef.current, Date.now()); }, []);
    const reset = useCallback(() => { clockRef.current = createActiveClock(Date.now()); }, []);

    return useMemo(() => ({ getActiveMs, pause, resume, reset }), [getActiveMs, pause, resume, reset]);
}
