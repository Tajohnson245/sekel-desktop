/**
 * Recently-run palette commands, most recent first, per device. A
 * convenience only: every read and write tolerates blocked storage.
 */
const KEY = 'sekel-palette-recent';
export const RECENT_MAX = 20;

export function readRecent(): string[] {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
    } catch {
        return [];
    }
}

/** Move `id` to the front and persist. Returns the new list. */
export function pushRecent(id: string, current: readonly string[] = readRecent()): string[] {
    const next = [id, ...current.filter((x) => x !== id)].slice(0, RECENT_MAX);
    try {
        localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
        /* storage blocked: keep the in-memory list */
    }
    return next;
}
