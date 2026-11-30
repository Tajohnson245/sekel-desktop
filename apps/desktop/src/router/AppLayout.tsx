import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronsRight } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { useProfileStore } from '../stores/profileStore';
import { useExamProfile, useUpdateExamProfile } from '../hooks/useExamProfile';
import { useActivePlan, usePlanRebalance, useClearPlanOverride, useUpdatePlanRate } from '../hooks/usePlan';
import { useToast } from '../components/UI';
import { addDaysToDateKey } from '../lib/localDate';
import DocumentsPage from '../components/AIStudy/DocumentsPage';
import { DeckEditorProvider } from '../contexts/DeckEditorContext';
import UpdateAvailableModal from '../components/Update/UpdateAvailableModal';
import FsrsGradingNotice from '../components/Study/FsrsGradingNotice';
import { OnboardingTour } from '../components/Onboarding/OnboardingTour';
import { FeatureUnlockTours } from '../components/Onboarding/FeatureUnlockTours';
import { useVisibleTourStepIds } from '../components/Onboarding/useVisibleTourStepIds';
import { useOnboardingStore, isOnboardingCompletedLocally, clearOnboardingCompletedLocally } from '../stores/onboardingStore';
import { useGlobalKeyboard } from '../hooks/useGlobalKeyboard';
import { useFocusModeStore } from '../stores/focusModeStore';
import { getUiValue, readLocal, setUiValue, writeLocal } from '../lib/uiState';
import { useReviewHistory } from '../hooks/useSessions';
import { recordFirstSeen } from '../lib/activation';
import Sidebar from './Sidebar';
import CommandPaletteHost from '../components/CommandPalette/CommandPaletteHost';
import { FsrsAutoReoptimize } from '../components/Study/FsrsAutoReoptimize';
import { SyncIndicator } from '../components/Sync/SyncIndicator';

/**
 * Rebalance notice — surfaces Plan Mode's silent morning rebalance (spec §9.1).
 * Kept functionally intact; restyled onto v2 tokens in index.css.
 */
function RebalanceBanner() {
    const { user } = useAuthStore();
    const userId = user?.id ?? '';
    const { t } = useTranslation();
    const { showToast } = useToast();

    const { data: examProfile } = useExamProfile();
    const examKey = examProfile?.exam_key ?? null;

    const { data: activePlanResult } = useActivePlan();
    const { data: delta } = usePlanRebalance(examKey);
    const clearOverride = useClearPlanOverride();
    const updateRate = useUpdatePlanRate();
    const updateExam = useUpdateExamProfile();

    const [dismissed, setDismissed] = useState(false);

    // One-time DB cleanup: if an override's expiry has passed, clear it so the
    // mirrored daily_new_limit doesn't linger.
    useEffect(() => {
        if (!userId) return;
        const expires = activePlanResult?.overrideExpiresAt;
        if (expires && new Date(expires) < new Date()) {
            clearOverride.mutate();
        }
    }, [userId, activePlanResult?.overrideExpiresAt]);

    // Per-device acknowledgement (spec: don't re-pop every launch). Stores the
    // highest daysMissed the user has already acted on; the banner only returns
    // when they miss MORE days than that. Both actions below also mutate the
    // plan so the detector itself stops firing — this is the belt-and-suspenders.
    // Keyed by the evaluation window too: accepting a rate restarts the window (and
    // daysMissed from 0), so an ack from the previous window must not hide it.
    const ackKey = userId && examKey && delta
        ? `sekel-rebalance-ack-${userId}-${examKey}-${delta.evaluatedSince}`
        : null;
    // Acks follow the user between computers (ui_state.rebalance_acks), with
    // the localStorage key as the offline / not-yet-loaded fallback.
    const ackSyncKey = examKey && delta ? `${examKey}:${delta.evaluatedSince}` : null;
    const ackDaysMissed = (() => {
        if (!ackKey || !ackSyncKey) return -1;
        const synced = getUiValue('rebalance_acks', ackSyncKey);
        if (typeof synced === 'number') return synced;
        const v = readLocal(ackKey);
        return v == null ? -1 : parseInt(v, 10);
    })();
    const recordAck = (days: number) => {
        if (!ackKey || !ackSyncKey) return;
        writeLocal(ackKey, String(days));
        setUiValue('rebalance_acks', ackSyncKey, days);
    };

    const busy = updateRate.isPending || updateExam.isPending;

    if (!delta || dismissed) return null;
    // Already acknowledged this many (or fewer) missed days — stay hidden.
    if (delta.daysMissed <= ackDaysMissed) return null;

    // "Got it" — accept the recomputed higher rate and commit it to the plan.
    const handleAccept = () => {
        if (!examKey) return;
        recordAck(delta.daysMissed);
        setDismissed(true);
        updateRate.mutate(
            { examKey, newRate: delta.newNewPerDay },
            {
                onSuccess: () => showToast(t('plan.rebalance_accepted', { defaultValue: 'Plan updated' }), 'success'),
                onError: () => { setDismissed(false); showToast(t('errors.generic', { defaultValue: 'Something went wrong' }), 'error'); },
            },
        );
    };

    // "Extend timeline instead" — push the exam date out just enough to keep the
    // current daily pace, then recompute from there.
    const handleExtend = () => {
        if (!examKey || !examProfile?.exam_date) return;
        const ratio = delta.previousNewPerDay > 0 ? delta.newNewPerDay / delta.previousNewPerDay : 1;
        const extraDays = Math.max(1, Math.ceil(delta.availableDaysRemaining * (ratio - 1)));
        // Calendar-date arithmetic from the date's own parts — a UTC parse +
        // toISOString() round-trip lost a day across a DST change.
        const newExamDate = addDaysToDateKey(examProfile.exam_date, extraDays);
        recordAck(delta.daysMissed);
        setDismissed(true);
        updateExam.mutate(
            { exam_date: newExamDate },
            {
                onSuccess: () => showToast(t('plan.timeline_extended', { defaultValue: 'Timeline extended' }), 'success'),
                onError: () => { setDismissed(false); showToast(t('errors.generic', { defaultValue: 'Something went wrong' }), 'error'); },
            },
        );
    };

    return (
        <div className="rebalance-banner">
            <span className="rebalance-banner-text">
                {t('plan.rebalance_banner', {
                    days: delta.daysMissed,
                    rate: delta.newNewPerDay,
                })}
            </span>
            <div className="rebalance-banner-actions">
                {delta.canExtendTimeline && (
                    <button className="btn btn-ghost btn-sm" onClick={handleExtend} disabled={busy}>
                        {t('plan.extend_timeline')}
                    </button>
                )}
                <button className="btn btn-primary btn-sm" onClick={handleAccept} disabled={busy}>
                    {t('plan.got_it')}
                </button>
            </div>
        </div>
    );
}

export default function AppLayout() {
    const { t } = useTranslation();
    const { user } = useAuthStore();
    const { profile } = useProfileStore();
    const userId = user?.id || '';
    const backgroundUrl = profile?.background_url;
    const location = useLocation();
    const isDocumentsRoute = location.pathname === '/documents';

    const onboardingPhase = useOnboardingStore((s) => s.phase);
    const startOnboarding = useOnboardingStore((s) => s.start);
    const visibleTourStepIds = useVisibleTourStepIds();
    const isProfileLoading = useProfileStore((s) => s.isLoading);
    const hasAttemptedProfileFetch = useProfileStore((s) => s.hasAttemptedFetch);
    const fetchProfile = useProfileStore((s) => s.fetchProfile);

    useGlobalKeyboard();
    // Focus mode (SEKEL-167): the study screen alone — no sidebar, no banners.
    const focusMode = useFocusModeStore((s) => s.active);

    // Time to first review (SEKEL-166): start the clock on this account's
    // first launch, once we know whether it has studied before.
    const { data: reviewHistory, isSuccess: reviewHistoryLoaded } = useReviewHistory(user?.id);
    useEffect(() => {
        if (!user?.id || !reviewHistoryLoaded) return;
        recordFirstSeen(user.id, { signupAt: user.created_at ?? null, hasReviews: (reviewHistory?.length ?? 0) > 0 });
    }, [user?.id, user?.created_at, reviewHistoryLoaded, reviewHistory]);

    // Collapsible sidebar (persisted).
    const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
        try { return localStorage.getItem('sekel-sidebar-collapsed') === '1'; } catch { return false; }
    });
    useEffect(() => {
        try { localStorage.setItem('sekel-sidebar-collapsed', sidebarCollapsed ? '1' : '0'); } catch { /* ignore */ }
    }, [sidebarCollapsed]);

    // Cloud sync wrote changes pulled from another device: refresh what's on
    // screen. (An open study session keeps its frozen queue.)
    const queryClient = useQueryClient();
    useEffect(() => {
        if (typeof window.electronAPI?.sync?.onApplied !== 'function') return;
        return window.electronAPI.sync.onApplied(() => { void queryClient.invalidateQueries(); });
    }, [queryClient]);

    // Help → Replay Tour from the native app menu.
    useEffect(() => {
        if (typeof window.electronAPI?.tour?.onReplay !== 'function') return;
        return window.electronAPI.tour.onReplay(() => {
            clearOnboardingCompletedLocally(userId);
            if (visibleTourStepIds.length > 0) startOnboarding(visibleTourStepIds);
        });
    }, [startOnboarding, visibleTourStepIds, userId]);

    // Fetch the profile as soon as we have a user, regardless of route.
    useEffect(() => {
        if (user?.id && !profile && !isProfileLoading && !hasAttemptedProfileFetch) {
            fetchProfile(user.id);
        }
    }, [user?.id, profile, isProfileLoading, hasAttemptedProfileFetch, fetchProfile]);

    useEffect(() => {
        if (!user) return;
        if (!hasAttemptedProfileFetch || isProfileLoading) return;
        if (onboardingPhase !== 'idle') return;
        const completedLocally = isOnboardingCompletedLocally(user.id);
        const needsTour = !profile || !profile.onboarded_at;
        if (needsTour && !completedLocally && visibleTourStepIds.length > 0) {
            startOnboarding(visibleTourStepIds);
        }
    }, [user, profile, hasAttemptedProfileFetch, isProfileLoading, onboardingPhase, startOnboarding, visibleTourStepIds]);

    return (
        <DeckEditorProvider>
            <div
                className={`app-shell ${backgroundUrl ? 'has-background' : ''} ${focusMode ? 'app-shell--focus' : ''}`}
                data-focus-mode={focusMode ? 'true' : undefined}
                style={backgroundUrl ? {
                    backgroundImage: `url(${backgroundUrl})`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    backgroundAttachment: 'fixed',
                } : undefined}
            >
                {!focusMode && <Sidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((c) => !c)} />}

                <div className="app-main">
                    {sidebarCollapsed && !focusMode && (
                        <button
                            className="sidebar-reopen"
                            onClick={() => setSidebarCollapsed(false)}
                            aria-label={t('nav.open_sidebar', { defaultValue: 'Open sidebar' })}
                            title={t('nav.open_sidebar', { defaultValue: 'Open sidebar' })}
                        >
                            <ChevronsRight size={16} />
                        </button>
                    )}
                    {sidebarCollapsed && !focusMode && userId && <SyncIndicator variant="dot" />}
                    {!focusMode && <RebalanceBanner />}
                    {!focusMode && <FsrsGradingNotice />}
                    <main className="main-content" data-testid="main-content">
                        {/* Always mounted so generated cards survive navigation */}
                        <div style={{ display: isDocumentsRoute ? 'contents' : 'none' }}>
                            <DocumentsPage userId={userId} />
                        </div>
                        {!isDocumentsRoute && <Outlet />}
                    </main>
                </div>

                <OnboardingTour />
                <FeatureUnlockTours />
                <UpdateAvailableModal />
                <CommandPaletteHost />
                <FsrsAutoReoptimize />
            </div>
        </DeckEditorProvider>
    );
}
