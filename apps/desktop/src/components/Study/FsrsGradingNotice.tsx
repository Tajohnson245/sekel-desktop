import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { getUiValue, readLocal, setUiValue, writeLocal } from '../../lib/uiState';

const NOTICE = 'fsrs_grading';

function localKey(userId: string): string {
    return `sekel-notice-${NOTICE}-${userId}`;
}

/**
 * One-time banner for users whose decks were on the retired "SM-2" mode
 * (SEKEL-159). That mode was a single Next button that rated every card Good;
 * those decks now get the four FSRS grades like every other deck. The local
 * migration flags affected users; dismissal is kept in ui_state (follows the
 * user) + localStorage, and the flag is cleared on this device.
 */
export default function FsrsGradingNotice() {
    const { t } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id ?? '');
    const queryClient = useQueryClient();
    const [dismissed, setDismissed] = useState(false);

    const alreadySeen = !!userId && (
        getUiValue('notices_seen', NOTICE) === true || readLocal(localKey(userId)) === '1'
    );

    const { data: pending = false } = useQuery({
        queryKey: ['fsrsGradingNotice', userId],
        queryFn: () => window.electronAPI.db.fetchFsrsGradingNotice(userId),
        enabled: !!userId && !alreadySeen,
        staleTime: Infinity,
    });

    if (!userId || !pending || alreadySeen || dismissed) return null;

    const dismiss = () => {
        setDismissed(true);
        writeLocal(localKey(userId), '1');
        setUiValue('notices_seen', NOTICE, true);
        void window.electronAPI.db.clearFsrsGradingNotice(userId)
            .catch(() => { /* the ui_state / localStorage ack still hides it */ })
            .finally(() => queryClient.setQueryData(['fsrsGradingNotice', userId], false));
    };

    return (
        <div className="rebalance-banner" role="status" data-testid="fsrs-grading-notice">
            <span className="rebalance-banner-text">
                {t('study.fsrs_notice.body')}
            </span>
            <div className="rebalance-banner-actions">
                <button className="btn btn-primary btn-sm" onClick={dismiss}>
                    {t('study.fsrs_notice.dismiss')}
                </button>
            </div>
        </div>
    );
}
