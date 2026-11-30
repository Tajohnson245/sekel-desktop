import { instrumentedHandle } from '@sekel/observability';
import { getPersonalizationStatus, optimizeForUser } from '../main/fsrs/service';
import { setPersonalizedWeights } from '../lib/fsrs';
import { normalizeWeights } from '../lib/fsrsPersonalization';

/**
 * Personalized FSRS parameters (SEKEL-170): history status, "Optimize now"
 * (progress events on fsrs:progress to the asking window) and the weights
 * the main process's own retrievability math should use.
 */
export function setupFsrsHandlers(): void {
    instrumentedHandle('fsrs:status', (_e, userId: unknown) => {
        if (typeof userId !== 'string' || !userId) throw new Error('fsrs:status: userId required');
        return getPersonalizationStatus(userId);
    });

    instrumentedHandle('fsrs:optimize', (e, userId: unknown) => {
        if (typeof userId !== 'string' || !userId) throw new Error('fsrs:optimize: userId required');
        const sender = (e as { sender?: { send: (ch: string, p: unknown) => void; isDestroyed?: () => boolean } }).sender;
        return optimizeForUser(userId, (progress) => {
            if (sender && !sender.isDestroyed?.()) sender.send('fsrs:progress', progress);
        });
    });

    instrumentedHandle('fsrs:setActiveWeights', (_e, w: unknown) => setPersonalizedWeights(normalizeWeights(w)));
}
