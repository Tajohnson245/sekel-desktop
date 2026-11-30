/**
 * A note's source link (SEKEL-165), fetched lazily over IPC. Study queues
 * don't carry the excerpt (it's only needed after a reveal), so the player
 * asks for it per note. Plain state + a small cache rather than React Query:
 * StudyPlayer renders without a QueryClient in tests and in the recap.
 */
import { useEffect, useState } from 'react';
import type { NoteSource } from '@sekel/db';

const cache = new Map<string, NoteSource | null>();

export function clearNoteSourceCache(): void {
    cache.clear();
}

export function useNoteSource(noteId: string | null | undefined, enabled = true): NoteSource | null {
    const [source, setSource] = useState<NoteSource | null>(() => (noteId ? cache.get(noteId) ?? null : null));
    useEffect(() => {
        if (!noteId || !enabled) { setSource(null); return; }
        if (cache.has(noteId)) { setSource(cache.get(noteId) ?? null); return; }
        const fetchSource = window.electronAPI?.db?.fetchNoteSource;
        if (typeof fetchSource !== 'function') { setSource(null); return; }
        let live = true;
        setSource(null);
        fetchSource(noteId)
            .then((s) => {
                cache.set(noteId, s ?? null);
                if (live) setSource(s ?? null);
            })
            .catch(() => { if (live) setSource(null); });
        return () => { live = false; };
    }, [noteId, enabled]);
    return source;
}
