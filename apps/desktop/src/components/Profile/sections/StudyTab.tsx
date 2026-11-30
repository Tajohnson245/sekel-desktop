import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BatchClassifyResult } from '../../../types/electron';
import { useAuthStore } from '../../../stores/authStore';
import { useProfileStore } from '../../../stores/profileStore';
import { Bell, Brain, Clock, Coffee, Gauge, GraduationCap, Keyboard, Lightbulb, Plus, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, Modal, useToast, ToggleSwitch, Select } from '../../UI';
import { useDecks } from '../../../hooks/useDecks';
import { useExamProfile, useUpdateExamProfile, useDeleteExamProfile } from '../../../hooks/useExamProfile';
import { useActivePlan } from '../../../hooks/usePlan';
import { isExamDateSet, EXAM_DATE_SENTINEL } from '../../../lib/queries';
import { ExamOnboardingModal } from '../../ExamOnboarding/ExamOnboardingModal';
import { useUiPrefsStore } from '../../../stores/uiPrefsStore';
import { BREAK_INTERVAL_OPTIONS, normalizeBreakInterval } from '../../../lib/focusSession';
import { RetentionTargetSetting } from './RetentionTargetSetting';
import { PersonalizeSchedulingSetting } from './PersonalizeSchedulingSetting';
import { StudyPlanSetting } from './StudyPlanSetting';

/** Bounds for the per-card time limit (seconds). */
const MIN_ANSWER_SECONDS = 10;
const MAX_ANSWER_SECONDS = 300;

export function StudyTab() {
    const { user } = useAuthStore();
    const { profile, upsertProfile } = useProfileStore();
    const { t } = useTranslation();
    const { showToast } = useToast();

    // Daily limits local state
    const [dailyNew, setDailyNew] = useState(profile?.daily_new_limit ?? 20);
    const [dailyReview, setDailyReview] = useState(profile?.daily_review_limit ?? 200);

    // Per-card time limit, saved on blur
    const [maxAnswerSeconds, setMaxAnswerSeconds] = useState(String(profile?.max_answer_seconds ?? 60));

    useEffect(() => {
        if (profile) {
            setDailyNew(profile.daily_new_limit ?? 20);
            setDailyReview(profile.daily_review_limit ?? 200);
            setMaxAnswerSeconds(String(profile.max_answer_seconds ?? 60));
        }
    }, [profile]);

    const saveMaxAnswerSeconds = () => {
        const parsed = Number(maxAnswerSeconds);
        const current = profile?.max_answer_seconds ?? 60;
        const next = Number.isFinite(parsed) && maxAnswerSeconds.trim() !== ''
            ? Math.max(MIN_ANSWER_SECONDS, Math.min(MAX_ANSWER_SECONDS, Math.round(parsed)))
            : current;
        setMaxAnswerSeconds(String(next));
        if (user?.id && next !== current) upsertProfile(user.id, { max_answer_seconds: next });
    };

    // Study keyboard preference (local + ui_state, no profile column)
    const spaceGradesGood = useUiPrefsStore((s) => s.spaceGradesGood);
    const setSpaceGradesGood = useUiPrefsStore((s) => s.setSpaceGradesGood);
    const breakIntervalMinutes = useUiPrefsStore((s) => s.breakIntervalMinutes);
    const setBreakIntervalMinutes = useUiPrefsStore((s) => s.setBreakIntervalMinutes);
    const askConfidence = useUiPrefsStore((s) => s.askConfidence);
    const setAskConfidence = useUiPrefsStore((s) => s.setAskConfidence);
    const explainAfterMiss = useUiPrefsStore((s) => s.explainAfterMiss);
    const setExplainAfterMiss = useUiPrefsStore((s) => s.setExplainAfterMiss);

    const { data: decks = [] } = useDecks();

    // Exam profile state
    const { data: examProfile } = useExamProfile();
    const { data: activePlanResult } = useActivePlan();
    const updateExamProfile = useUpdateExamProfile();
    const deleteExamProfile = useDeleteExamProfile();
    const [showExamModal, setShowExamModal] = useState(false);
    const [confirmDeleteExam, setConfirmDeleteExam] = useState(false);
    const [localExamDate, setLocalExamDate] = useState('');
    const [localSessionMode, setLocalSessionMode] = useState<'auto' | 'mixed' | 'triage'>('auto');
    const [showDateConfirm, setShowDateConfirm] = useState(false);

    // Classify Cards state
    const queryClient = useQueryClient();
    const [classifyDeckId, setClassifyDeckId] = useState('');
    const [classifyForce, setClassifyForce] = useState(false);
    const [classifyRunning, setClassifyRunning] = useState(false);
    const [classifyResult, setClassifyResult] = useState<BatchClassifyResult | 'empty' | null>(null);
    const [confirmClearClassifications, setConfirmClearClassifications] = useState(false);
    const [clearingClassifications, setClearingClassifications] = useState(false);

    useEffect(() => {
        if (examProfile) {
            setLocalExamDate(isExamDateSet(examProfile.exam_date) ? examProfile.exam_date : '');
            setLocalSessionMode(examProfile.session_mode);
        }
    }, [examProfile]);

    const persistedExamDate = isExamDateSet(examProfile?.exam_date) ? examProfile?.exam_date ?? '' : '';

    const saveExamDate = () => {
        updateExamProfile.mutate(
            { exam_date: localExamDate || EXAM_DATE_SENTINEL },
            { onSuccess: () => showToast(t('exam.date_saved'), 'success') }
        );
    };

    const handleExamDateBlur = () => {
        if (localExamDate === persistedExamDate) return;
        if (activePlanResult) {
            setShowDateConfirm(true);
        } else {
            saveExamDate();
        }
    };

    const handleConfirmDateChange = () => {
        saveExamDate();
        setShowDateConfirm(false);
    };

    const handleCancelDateChange = () => {
        setLocalExamDate(persistedExamDate);
        setShowDateConfirm(false);
    };

    const handleRemoveExam = () => {
        const hadPlan = !!activePlanResult?.plan.id;
        deleteExamProfile.mutate(undefined, {
            onSuccess: () => {
                setConfirmDeleteExam(false);
                showToast(hadPlan ? t('exam.removed_plan_archived') : t('exam.removed'), 'success');
            },
            onError: () => showToast(t('exam.remove_error'), 'error'),
        });
    };

    const handleSessionModeChange = (mode: 'auto' | 'mixed' | 'triage') => {
        setLocalSessionMode(mode);
        updateExamProfile.mutate(
            { session_mode: mode },
            { onSuccess: () => showToast(t('exam.mode_saved'), 'success') }
        );
    };

    const handleExamSwitchComplete = async () => {
        setShowExamModal(false);
    };

    // Classification feeds the deck counts, yield chips, plans and study queues.
    const refreshClassificationData = () => {
        for (const key of ['decks', 'deckYieldMix', 'plan', 'study']) {
            void queryClient.invalidateQueries({ queryKey: [key] });
        }
    };

    // skipRelevanceCheck: "Classify anyway" after the deck check said the deck
    // doesn't look like exam material.
    const handleClassify = async (skipRelevanceCheck = false) => {
        if (!classifyDeckId || !examProfile) return;
        setClassifyRunning(true);
        setClassifyResult(null);
        setConfirmClearClassifications(false);
        try {
            const cards = await window.electronAPI.db.fetchAllCardsForDeck(classifyDeckId);
            if (cards.length === 0) {
                setClassifyResult('empty');
                return;
            }
            const cardIds = cards.map((c: { id: string }) => c.id);
            const result = await window.electronAPI.yield.classifyBatch(
                cardIds,
                examProfile.exam_key,
                classifyForce,
                { skipRelevanceCheck },
            );
            setClassifyResult(result);
            refreshClassificationData();
        } catch {
            showToast(t('classify.error'), 'error');
        } finally {
            setClassifyRunning(false);
        }
    };

    const handleClearClassifications = async () => {
        if (!classifyDeckId || !examProfile) return;
        setClearingClassifications(true);
        try {
            const { clearedCards } = await window.electronAPI.yield.clearDeckClassifications(
                classifyDeckId,
                examProfile.exam_key,
            );
            setClassifyResult(null);
            setConfirmClearClassifications(false);
            refreshClassificationData();
            showToast(t('classify.cleared', { count: clearedCards }), 'success');
        } catch {
            showToast(t('classify.clear_error'), 'error');
        } finally {
            setClearingClassifications(false);
        }
    };

    // Time Travel state
    const [ttDaysBack, setTtDaysBack] = useState(7);
    const [ttPreview, setTtPreview] = useState<{ overdueCount: number; windowDays: number; dailyTarget: number; distribution: { date: string; count: number }[] } | null>(null);
    const [ttLoading, setTtLoading] = useState(false);
    const [ttExecuting, setTtExecuting] = useState(false);

    const handleTimeTravelCheck = async () => {
        if (!user) return;
        setTtLoading(true);
        setTtPreview(null);
        try {
            const preview = await window.electronAPI.db.timeTravelPreview(user.id, ttDaysBack);
            setTtPreview(preview);
        } catch (_error) {
            showToast(t('time_travel.error'), 'error');
        } finally {
            setTtLoading(false);
        }
    };

    const handleTimeTravelExecute = async () => {
        if (!user) return;
        setTtExecuting(true);
        try {
            await window.electronAPI.db.timeTravelExecute(user.id, ttDaysBack);
            showToast(t('time_travel.success'), 'success');
            setTtPreview(null);
        } catch (_error) {
            showToast(t('time_travel.error'), 'error');
        } finally {
            setTtExecuting(false);
        }
    };

    return (
        <section className="profile-section">
            <div className="section-header">
                <h3>{t('profile.tab_study')}</h3>
            </div>

            <div className="profile-grid">
                {/* Exam Configuration */}
                <div className="profile-field profile-field--full">
                    <div className="profile-field-row profile-field-row--mb">
                        <div>
                            <label className="field-label">
                                <GraduationCap size={14} className="field-icon" />
                                {t('exam.settings_title')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('exam.settings_desc')}
                            </p>
                        </div>
                    </div>

                    {examProfile ? (
                        <div style={{ marginTop: '0.75rem' }}>
                            <div style={{ marginBottom: '0.75rem', fontSize: '0.9rem' }}>
                                <strong>{examProfile.exam_label}</strong>
                            </div>

                            <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                                <div>
                                    <label className="field-label field-label--sm">
                                        {t('exam.date_label')}
                                    </label>
                                    <input
                                        type="date"
                                        className="field-input"
                                        value={localExamDate}
                                        onChange={(e) => setLocalExamDate(e.target.value)}
                                        onBlur={handleExamDateBlur}
                                        min={new Date().toISOString().split('T')[0]}
                                        style={{ width: '170px' }}
                                    />
                                </div>

                                <div className="study-session-mode">
                                    <label className="field-label field-label--sm">
                                        {t('exam.session_mode_label')}
                                    </label>
                                    <Select
                                        value={localSessionMode}
                                        onChange={(e) => handleSessionModeChange(e.target.value as 'auto' | 'mixed' | 'triage')}
                                        options={[
                                            { value: 'auto',    label: t('exam.mode_auto') },
                                            { value: 'mixed',   label: t('exam.mode_mixed') },
                                            { value: 'triage',  label: t('exam.mode_triage') },
                                        ]}
                                    />
                                </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                <Button variant="secondary" onClick={() => setShowExamModal(true)}>
                                    {t('exam.change_exam')}
                                </Button>
                                {confirmDeleteExam ? (
                                    <>
                                        <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                                            {activePlanResult
                                                ? t('exam.remove_confirm_with_plan')
                                                : t('exam.remove_confirm')}
                                        </span>
                                        <Button
                                            variant="danger"
                                            onClick={handleRemoveExam}
                                            isLoading={deleteExamProfile.isPending}
                                            disabled={deleteExamProfile.isPending}
                                        >
                                            {t('common.confirm')}
                                        </Button>
                                        <Button variant="ghost" onClick={() => setConfirmDeleteExam(false)}>
                                            {t('common.cancel')}
                                        </Button>
                                    </>
                                ) : (
                                    <Button variant="ghost" onClick={() => setConfirmDeleteExam(true)}>
                                        {t('common.remove')}
                                    </Button>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div style={{ marginTop: '0.75rem' }}>
                            <Button variant="primary" onClick={() => setShowExamModal(true)}>
                                {t('exam.setup_exam')}
                            </Button>
                        </div>
                    )}

                    <ExamOnboardingModal
                        isOpen={showExamModal}
                        onClose={() => setShowExamModal(false)}
                        onComplete={handleExamSwitchComplete}
                    />

                    <Modal
                        isOpen={showDateConfirm}
                        onClose={handleCancelDateChange}
                        title={t('exam.update_date_title')}
                        size="sm"
                        footer={
                            <>
                                <Button variant="ghost" onClick={handleCancelDateChange}>
                                    {t('common.cancel')}
                                </Button>
                                <Button
                                    variant="primary"
                                    onClick={handleConfirmDateChange}
                                    isLoading={updateExamProfile.isPending}
                                    disabled={updateExamProfile.isPending}
                                >
                                    {t('exam.update_date_button')}
                                </Button>
                            </>
                        }
                    >
                        <p style={{ margin: 0, fontSize: '0.9rem' }}>
                            {t('exam.update_date_desc')}
                        </p>
                    </Modal>
                </div>

                {/* Desired retention + workload preview (SEKEL-163) */}
                <RetentionTargetSetting />

                {/* Personalized FSRS parameters (SEKEL-170) */}
                <PersonalizeSchedulingSetting />

                {/* Classify Cards */}
                <div className="profile-field profile-field--full">
                    <label className="field-label">
                        <Brain size={14} className="field-icon" />
                        {t('classify.section_title')}
                    </label>
                    <p className="text-muted field-helper field-helper--mb">
                        {examProfile
                            ? t('classify.section_desc', { examLabel: examProfile.exam_label })
                            : t('classify.no_exam_hint')}
                    </p>

                    {examProfile ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                            <Select
                                containerClassName="study-classify-deck"
                                value={classifyDeckId}
                                onChange={(e) => {
                                    setClassifyDeckId(e.target.value);
                                    setClassifyResult(null);
                                    setConfirmClearClassifications(false);
                                }}
                                disabled={classifyRunning || clearingClassifications}
                                placeholder={t('classify.select_deck_placeholder')}
                                options={decks.map(deck => ({ value: deck.id, label: deck.name }))}
                            />

                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={classifyForce}
                                    onChange={(e) => setClassifyForce(e.target.checked)}
                                    disabled={classifyRunning || clearingClassifications}
                                />
                                {t('classify.force_reclassify')}
                            </label>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <Button
                                    variant="primary"
                                    onClick={() => handleClassify()}
                                    disabled={!classifyDeckId || classifyRunning || clearingClassifications}
                                    isLoading={classifyRunning}
                                >
                                    {classifyRunning ? t('classify.running') : t('classify.run_button')}
                                </Button>

                                {confirmClearClassifications ? (
                                    <>
                                        <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                                            {t('classify.clear_confirm', { examLabel: examProfile.exam_label })}
                                        </span>
                                        <Button
                                            variant="danger"
                                            onClick={handleClearClassifications}
                                            isLoading={clearingClassifications}
                                            disabled={clearingClassifications}
                                        >
                                            {t('common.confirm')}
                                        </Button>
                                        <Button variant="ghost" onClick={() => setConfirmClearClassifications(false)}>
                                            {t('common.cancel')}
                                        </Button>
                                    </>
                                ) : (
                                    <Button
                                        variant="ghost"
                                        onClick={() => setConfirmClearClassifications(true)}
                                        disabled={!classifyDeckId || classifyRunning || clearingClassifications}
                                    >
                                        {t('classify.clear_button')}
                                    </Button>
                                )}
                            </div>

                            {classifyResult === 'empty' && (
                                <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                                    {t('classify.no_cards')}
                                </span>
                            )}

                            {classifyResult && classifyResult !== 'empty' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                                    <span>
                                        {t('classify.summary', {
                                            classified: classifyResult.classified,
                                            notRelated: classifyResult.notRelated,
                                            skipped: classifyResult.skipped,
                                        })}
                                        {classifyResult.errors > 0 && (
                                            <span style={{ color: 'var(--danger, #c0392b)', marginLeft: 6 }}>
                                                · {t('classify.failed', { count: classifyResult.errors })}
                                            </span>
                                        )}
                                    </span>

                                    {classifyResult.stoppedEarly && (
                                        <span style={{ color: 'var(--danger, #c0392b)' }}>
                                            {t('classify.stopped_early')}
                                        </span>
                                    )}

                                    {classifyResult.skippedDecks.map((d) => (
                                        <div
                                            key={d.deckId}
                                            role="status"
                                            style={{
                                                padding: '0.75rem',
                                                border: '1px solid var(--border)',
                                                borderRadius: 'var(--radius, 8px)',
                                                background: 'var(--bg-secondary)',
                                            }}
                                        >
                                            <p style={{ margin: '0 0 0.5rem' }}>
                                                {t('classify.deck_not_relevant', {
                                                    deckName: d.deckName,
                                                    examLabel: examProfile.exam_label,
                                                    relevant: d.relevant,
                                                    sampled: d.sampled,
                                                })}
                                                {d.subject && <> {t('classify.deck_subject', { subject: d.subject })}</>}
                                            </p>
                                            <Button
                                                variant="secondary"
                                                onClick={() => handleClassify(true)}
                                                disabled={classifyRunning || clearingClassifications}
                                            >
                                                {t('classify.classify_anyway')}
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ) : null}
                </div>

                {/* When and where you study — the if-then plan (SEKEL-166) */}
                <StudyPlanSetting />

                {/* Notification Reminders */}
                <div className="profile-field profile-field--full">
                    <div className="profile-field-row profile-field-row--mb">
                        <div>
                            <label className="field-label">
                                <Bell size={14} className="field-icon" />
                                {t('profile.notifications')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('profile.notifications_desc')}
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={profile?.notifications_enabled ?? false}
                            onChange={(next) => {
                                if (user?.id) {
                                    upsertProfile(user.id, { notifications_enabled: next });
                                    window.electronAPI?.notify.configure({
                                        userId: user.id,
                                        enabled: next,
                                        reminderTimes: profile?.reminder_times ?? [],
                                    });
                                }
                            }}
                        />
                    </div>

                    {(profile?.notifications_enabled ?? false) && (
                        <div style={{ marginTop: '0.75rem' }}>
                            <label className="field-label" style={{ fontSize: '0.85rem', marginBottom: '0.5rem', display: 'block' }}>
                                {t('profile.reminder_times')}
                            </label>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                {(profile?.reminder_times ?? []).map((time, idx) => (
                                    <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        <input
                                            type="time"
                                            value={time}
                                            onChange={(e) => {
                                                const times = [...(profile?.reminder_times ?? [])];
                                                times[idx] = e.target.value;
                                                if (user?.id) {
                                                    upsertProfile(user.id, { reminder_times: times });
                                                    window.electronAPI?.notify.configure({
                                                        userId: user.id,
                                                        enabled: true,
                                                        reminderTimes: times,
                                                    });
                                                }
                                            }}
                                            className="field-input"
                                            style={{ width: '140px' }}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const times = (profile?.reminder_times ?? []).filter((_, i) => i !== idx);
                                                if (user?.id) {
                                                    upsertProfile(user.id, { reminder_times: times });
                                                    window.electronAPI?.notify.configure({
                                                        userId: user.id,
                                                        enabled: true,
                                                        reminderTimes: times,
                                                    });
                                                }
                                            }}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                cursor: 'pointer',
                                                color: 'var(--text-muted)',
                                                padding: '4px',
                                                display: 'flex',
                                                alignItems: 'center',
                                            }}
                                            aria-label={t('common.remove')}
                                        >
                                            <X size={16} />
                                        </button>
                                    </div>
                                ))}
                                {(profile?.reminder_times ?? []).length < 5 && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const times = [...(profile?.reminder_times ?? []), '09:00'];
                                            if (user?.id) {
                                                upsertProfile(user.id, { reminder_times: times });
                                                window.electronAPI?.notify.configure({
                                                    userId: user.id,
                                                    enabled: true,
                                                    reminderTimes: times,
                                                });
                                            }
                                        }}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            background: 'none',
                                            border: '1px dashed var(--border)',
                                            borderRadius: '6px',
                                            padding: '6px 12px',
                                            cursor: 'pointer',
                                            color: 'var(--text-muted)',
                                            fontSize: '0.85rem',
                                            width: 'fit-content',
                                        }}
                                    >
                                        <Plus size={14} />
                                        {t('profile.add_reminder')}
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* SEKEL Intelligence */}
                <div className="profile-field profile-field--full">
                    <div className="profile-field-row">
                        <div>
                            <label className="field-label">
                                <Sparkles size={14} className="field-icon" />
                                SEKEL Intelligence
                            </label>
                            <p className="text-muted field-helper">
                                {t('profile.intelligence_desc')}
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={profile?.intelligence_enabled ?? true}
                            onChange={(next) => {
                                if (user?.id) {
                                    upsertProfile(user.id, { intelligence_enabled: next });
                                }
                            }}
                        />
                    </div>
                </div>

                {/* Study Timer */}
                <div className="profile-field profile-field--full">
                    <div className="profile-field-row">
                        <div>
                            <label className="field-label">
                                <Clock size={14} className="field-icon" />
                                {t('profile.show_timer')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('profile.show_timer_desc')}
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={profile?.show_timer ?? true}
                            onChange={(next) => {
                                if (user?.id) {
                                    upsertProfile(user.id, { show_timer: next });
                                }
                            }}
                        />
                    </div>

                    <div className="profile-field-row" style={{ marginTop: '0.75rem' }}>
                        <div>
                            <label className="field-label field-label--sm" htmlFor="max-answer-seconds">
                                {t('profile.max_answer_seconds')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('profile.max_answer_seconds_desc')}
                            </p>
                        </div>
                        <input
                            id="max-answer-seconds"
                            data-testid="max-answer-seconds"
                            type="number"
                            className="field-input"
                            min={MIN_ANSWER_SECONDS}
                            max={MAX_ANSWER_SECONDS}
                            value={maxAnswerSeconds}
                            onChange={(e) => setMaxAnswerSeconds(e.target.value)}
                            onBlur={saveMaxAnswerSeconds}
                            style={{ width: '90px' }}
                        />
                    </div>

                    <div className="profile-field-row" style={{ marginTop: '0.75rem' }}>
                        <div>
                            <label className="field-label field-label--sm">
                                {t('profile.auto_advance')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('profile.auto_advance_desc')}
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={profile?.auto_advance_on_timeout ?? false}
                            onChange={(next) => {
                                if (user?.id) {
                                    upsertProfile(user.id, { auto_advance_on_timeout: next });
                                }
                            }}
                        />
                    </div>
                </div>

                {/* Study keyboard */}
                <div className="profile-field profile-field--full">
                    <div className="profile-field-row">
                        <div>
                            <label className="field-label">
                                <Keyboard size={14} className="field-icon" />
                                {t('profile.space_grades_good')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('profile.space_grades_good_desc')}
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={spaceGradesGood}
                            onChange={setSpaceGradesGood}
                        />
                    </div>
                </div>

                {/* Pre-reveal confidence (SEKEL-168) */}
                <div className="profile-field profile-field--full" id="study-confidence">
                    <div className="profile-field-row">
                        <div>
                            <label className="field-label">
                                <Gauge size={14} className="field-icon" />
                                {t('confidence.setting_label')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('confidence.setting_desc')}
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={askConfidence}
                            onChange={setAskConfidence}
                        />
                    </div>
                </div>

                {/* "Why?" after a miss (SEKEL-171) */}
                <div className="profile-field profile-field--full" id="study-explain">
                    <div className="profile-field-row">
                        <div>
                            <label className="field-label">
                                <Lightbulb size={14} className="field-icon" />
                                {t('explain.setting_label')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('explain.setting_desc')}
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={explainAfterMiss}
                            onChange={setExplainAfterMiss}
                        />
                    </div>
                </div>

                {/* Study breaks (SEKEL-167) */}
                <div className="profile-field profile-field--full" id="study-breaks">
                    <div className="profile-field-row">
                        <div>
                            <label className="field-label" htmlFor="break-interval">
                                <Coffee size={14} className="field-icon" />
                                {t('focus.break.setting_label')}
                            </label>
                            <p className="text-muted field-helper">
                                {t('focus.break.setting_desc')}
                            </p>
                        </div>
                        <Select
                            id="break-interval"
                            data-testid="break-interval"
                            value={String(breakIntervalMinutes)}
                            onChange={(e) => setBreakIntervalMinutes(normalizeBreakInterval(e.target.value))}
                            style={{ minWidth: '11rem' }}
                            options={BREAK_INTERVAL_OPTIONS.map((m) => ({
                                value: String(m),
                                label: m === 0 ? t('focus.break.setting_off') : t('focus.break.setting_minutes', { count: m }),
                            }))}
                        />
                    </div>
                </div>

                {/* Daily Study Limits */}
                <div className="profile-field profile-field--full">
                    <div className="profile-field-row profile-field-row--mb">
                        <div>
                            <label className="field-label">{t('profile.daily_limits')}</label>
                            <p className="text-muted field-helper">
                                {t('profile.daily_limits_desc')}
                            </p>
                        </div>
                        <ToggleSwitch
                            checked={profile?.daily_limits_enabled ?? true}
                            onChange={(next) => {
                                if (user?.id) {
                                    upsertProfile(user.id, { daily_limits_enabled: next });
                                }
                            }}
                        />
                    </div>

                    {(profile?.daily_limits_enabled ?? true) && (
                        <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.75rem' }}>
                            <div>
                                <label className="field-label field-label--sm">
                                    {t('profile.new_cards_per_day')}
                                </label>
                                <input
                                    type="number"
                                    min={0}
                                    max={9999}
                                    className="field-input"
                                    value={dailyNew}
                                    onChange={(e) => setDailyNew(Number(e.target.value))}
                                    onBlur={() => {
                                        if (user?.id) {
                                            upsertProfile(user.id, { daily_new_limit: dailyNew });
                                        }
                                    }}
                                    style={{ width: '90px' }}
                                />
                            </div>
                            <div>
                                <label className="field-label field-label--sm">
                                    {t('profile.reviews_per_day')}
                                </label>
                                <input
                                    type="number"
                                    min={0}
                                    max={9999}
                                    className="field-input"
                                    value={dailyReview}
                                    onChange={(e) => setDailyReview(Number(e.target.value))}
                                    onBlur={() => {
                                        if (user?.id) {
                                            upsertProfile(user.id, { daily_review_limit: dailyReview });
                                        }
                                    }}
                                    style={{ width: '90px' }}
                                />
                            </div>
                        </div>
                    )}
                </div>

                {/* Time Travel */}
                <div className="profile-field profile-field--full">
                    <label className="field-label">
                        <Clock size={14} className="field-icon" />
                        {t('time_travel.title')}
                    </label>
                    <p className="text-muted field-helper field-helper--mb">
                        {t('time_travel.description')}
                    </p>

                    <div style={{ display: 'flex', alignItems: 'flex-end', gap: '1rem' }}>
                        <div>
                            <label className="field-label field-label--sm">
                                {t('time_travel.days_back')}
                            </label>
                            <input
                                type="number"
                                min={1}
                                max={7}
                                className="field-input"
                                value={ttDaysBack}
                                onChange={(e) => {
                                    setTtDaysBack(Math.max(1, Math.min(7, Number(e.target.value))));
                                    setTtPreview(null);
                                }}
                                style={{ width: '60px' }}
                            />
                        </div>
                        <Button
                            variant="secondary"
                            onClick={handleTimeTravelCheck}
                            isLoading={ttLoading}
                            disabled={ttLoading}
                        >
                            {t('time_travel.check')}
                        </Button>
                    </div>

                    {ttPreview && (
                        <div style={{
                            marginTop: '1rem',
                            padding: '1rem',
                            border: '1px solid var(--border)',
                            borderRadius: 'var(--radius, 8px)',
                            background: 'var(--bg-secondary)',
                        }}>
                            {ttPreview.overdueCount === 0 ? (
                                <p className="text-muted" style={{ margin: 0, fontSize: '0.85rem' }}>
                                    {t('time_travel.no_overdue')}
                                </p>
                            ) : (
                                <>
                                    <p style={{ margin: '0 0 0.25rem', fontWeight: 600 }}>
                                        {t('time_travel.overdue_found', { count: ttPreview.overdueCount })}
                                    </p>
                                    <p className="text-muted" style={{ margin: '0 0 0.75rem', fontSize: '0.85rem' }}>
                                        {t('time_travel.spread_across', {
                                            days: ttPreview.windowDays,
                                            perDay: Math.ceil(ttPreview.overdueCount / ttPreview.windowDays),
                                        })}
                                    </p>

                                    <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 1rem', fontSize: '0.85rem' }}>
                                        {ttPreview.distribution.map((d) => (
                                            <li key={d.date} style={{ padding: '0.2rem 0', color: 'var(--text-secondary)' }}>
                                                {t('time_travel.date_count', { date: d.date, count: d.count })}
                                            </li>
                                        ))}
                                    </ul>

                                    <Button
                                        variant="primary"
                                        onClick={handleTimeTravelExecute}
                                        isLoading={ttExecuting}
                                        disabled={ttExecuting}
                                    >
                                        {t('time_travel.redistribute')}
                                    </Button>
                                </>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </section>
    );
}
