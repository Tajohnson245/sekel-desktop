import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../UI';
import { useAuthStore } from '../../stores/authStore';
import { useUiPrefsStore } from '../../stores/uiPrefsStore';
import { runFsrsOptimization } from '../../hooks/useFsrsPersonalization';
import { improvementPct, shouldAutoReoptimize } from '../../lib/fsrsPersonalization';

/** Wait this long after start-up so the optimizer never competes with the first screen. */
const START_DELAY_MS = 60_000;

/**
 * Monthly background re-optimize (SEKEL-170): for someone already on
 * personalized FSRS parameters, once a month after the last fit and when
 * their history grew by a quarter, refit quietly and tell them with an
 * in-app toast if the new fit was adopted. Once per app session.
 */
export function FsrsAutoReoptimize() {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const userId = useAuthStore((s) => s.user?.id);
    const saved = useUiPrefsStore((s) => s.personalizedFsrs);
    const done = useRef(false);

    useEffect(() => {
        if (!userId || !saved || done.current) return;
        const id = setTimeout(() => {
            void (async () => {
                if (done.current) return;
                done.current = true;
                try {
                    const status = await window.electronAPI.fsrs.status(userId);
                    const current = useUiPrefsStore.getState().personalizedFsrs;
                    if (!shouldAutoReoptimize(current, status.reviewCount)) return;
                    const outcome = await runFsrsOptimization(userId, { background: true });
                    if (outcome?.status === 'adopted') {
                        const pct = improvementPct(outcome.defaults, outcome.fitted);
                        const n = outcome.eligibility.reviewCount.toLocaleString();
                        showToast(pct > 0
                            ? t('fsrs_personalize.toast_auto', { n, pct })
                            : t('fsrs_personalize.toast_auto_slight', { n }), 'success');
                    }
                } catch { /* background: never bother the user */ }
            })();
        }, START_DELAY_MS);
        return () => clearTimeout(id);
    }, [userId, saved, showToast, t]);

    return null;
}
