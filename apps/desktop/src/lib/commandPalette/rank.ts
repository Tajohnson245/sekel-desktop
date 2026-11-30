import { bestScore } from './fuzzy';
import type { PaletteCommand } from './types';

/**
 * Ranking (SEKEL-164): match quality first (exact/prefix > word prefix >
 * substring > fuzzy, see fuzzy.ts), then boosts for commands used recently
 * and commands relevant to the current screen. Boosts are capped below the
 * gap between tiers, so a prefix match always beats a fuzzy one.
 */
export const RECENT_BOOST_MAX = 120;
export const CONTEXT_BOOST = 80;

export interface RankOptions {
    /** Most-recent-first command ids. */
    recent?: readonly string[];
    /** Max results returned. */
    limit?: number;
}

export interface RankedCommand {
    command: PaletteCommand;
    score: number;
}

export function recencyBoost(id: string, recent: readonly string[] = []): number {
    const i = recent.indexOf(id);
    if (i < 0) return 0;
    // Linear decay: most recent gets the full boost, the 20th still a little.
    return Math.max(10, Math.round(RECENT_BOOST_MAX * (1 - i / Math.max(recent.length, 20))));
}

export function rankCommands(
    commands: readonly PaletteCommand[],
    query: string,
    opts: RankOptions = {},
): RankedCommand[] {
    const { recent = [], limit = 50 } = opts;
    const q = query.trim();
    if (!q) return [];
    const ranked: RankedCommand[] = [];
    for (const command of commands) {
        const match = bestScore(q, [command.label, ...(command.aliases ?? [])]);
        if (match === null) continue;
        const score = match
            + recencyBoost(command.id, recent)
            + (command.contextual ? CONTEXT_BOOST : 0)
            + (command.weight ?? 0);
        ranked.push({ command, score });
    }
    ranked.sort((a, b) => b.score - a.score || a.command.label.localeCompare(b.command.label));
    return ranked.slice(0, limit);
}

export interface EmptyStateSections {
    recent: PaletteCommand[];
    suggested: PaletteCommand[];
}

/**
 * Empty query: "Recent" (last used, still available here) then "Suggested"
 * (context-relevant first, then the command's own suggestion order).
 */
export function emptyStateSections(
    commands: readonly PaletteCommand[],
    recentIds: readonly string[],
    { recentLimit = 5, suggestedLimit = 8 } = {},
): EmptyStateSections {
    const byId = new Map(commands.map((c) => [c.id, c]));
    const recent: PaletteCommand[] = [];
    for (const id of recentIds) {
        const c = byId.get(id);
        if (c) recent.push(c);
        if (recent.length >= recentLimit) break;
    }
    const taken = new Set(recent.map((c) => c.id));
    const suggested = commands
        .filter((c) => !taken.has(c.id) && (c.suggest !== undefined || c.contextual))
        .sort((a, b) =>
            Number(!!b.contextual) - Number(!!a.contextual)
            || (a.suggest ?? 99) - (b.suggest ?? 99))
        .slice(0, suggestedLimit);
    return { recent, suggested };
}
