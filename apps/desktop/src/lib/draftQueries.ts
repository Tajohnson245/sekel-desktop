/**
 * Client-bound shim — wraps window.electronAPI.db draft IPC calls so callers
 * don't need to import or use IPC directly.
 */

import type { DraftCardInsert, DraftCard } from '@sekel/db';

const db = () => window.electronAPI.db;

export const fetchDrafts = (userId: string) => db().fetchDrafts(userId);
export const saveDraft = (userId: string, draft: DraftCardInsert) => db().saveDraft(userId, draft);
export const saveDrafts = (userId: string, drafts: DraftCardInsert[]) => db().saveDrafts(userId, drafts);
export const updateDraft = (id: string, updates: Partial<Pick<DraftCard, 'front' | 'back'>>) => db().updateDraft(id, updates);
export const deleteDraft = (id: string) => db().deleteDraft(id);
export const deleteDrafts = (userId: string, ids: string[]) => db().deleteDrafts(userId, ids);
export const acceptDrafts = (userId: string, ids: string[], deckId: string) => db().acceptDrafts(userId, ids, deckId);
export const clearDrafts = (userId: string) => db().clearDrafts(userId);
