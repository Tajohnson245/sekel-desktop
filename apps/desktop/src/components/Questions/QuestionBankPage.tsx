import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ListChecks, Sparkles, Play, GraduationCap, Timer, Lightbulb } from 'lucide-react';
import type { Question, QuestionMode } from '@sekel/db';
import type { QuestionPool } from '../../types/electron';
import { useAuthStore } from '../../stores/authStore';
import { useQuestionBankSummary, useQuestionDrafts, questionKeys } from '../../hooks/useQuestions';
import { DEFAULT_SECONDS_PER_QUESTION, clampSecondsPerQuestion } from '../../lib/questionSession';
import { Button, Input, Select, useToast } from '../UI';
import QuestionBlock from './QuestionBlock';
import QuestionDraftReviewContainer from './QuestionDraftReviewContainer';
import './QuestionBank.css';

const MODES: Array<{ mode: QuestionMode; icon: typeof GraduationCap }> = [
    { mode: 'tutor', icon: GraduationCap },
    { mode: 'exam', icon: Timer },
    { mode: 'pretest', icon: Lightbulb },
];
export const DEFAULT_BLOCK_SIZE = 10;
export const MAX_BLOCK_SIZE = 40;

interface RunningBlock {
    questions: Question[];
    mode: QuestionMode;
    blockId: string;
    secondsPerQuestion: number;
}

/**
 * The question bank (SEKEL-172): build a block from the decks / systems you
 * pick, in Tutor (feedback after each answer), Timed (exam conditions,
 * review at the end) or Pretest (unseen questions before you study), and
 * review AI-written question drafts.
 */
export default function QuestionBankPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const { showToast } = useToast();
    const qc = useQueryClient();
    const userId = useAuthStore((s) => s.user?.id);
    const { data: summary } = useQuestionBankSummary();
    const { data: drafts = [] } = useQuestionDrafts();

    const [tab, setTab] = useState<'practice' | 'drafts'>(params.get('tab') === 'drafts' ? 'drafts' : 'practice');
    const [mode, setMode] = useState<QuestionMode>('tutor');
    const [deckIds, setDeckIds] = useState<Set<string>>(new Set());
    const [systemKeys, setSystemKeys] = useState<Set<string>>(new Set());
    const [pool, setPool] = useState<QuestionPool>('all');
    const [count, setCount] = useState(DEFAULT_BLOCK_SIZE);
    const [secondsPerQ, setSecondsPerQ] = useState(DEFAULT_SECONDS_PER_QUESTION);
    const [running, setRunning] = useState<RunningBlock | null>(null);
    const [starting, setStarting] = useState(false);

    const deckLabel = useMemo(() => {
        const m = new Map((summary?.byDeck ?? []).map((d) => [d.deckId, d.deckName]));
        return (id: string) => m.get(id) ?? '';
    }, [summary]);
    const systemLabel = useMemo(() => {
        const m = new Map((summary?.bySystem ?? []).map((s) => [s.systemKey, s.label]));
        return (key: string) => m.get(key) ?? key;
    }, [summary]);

    const effectivePool: QuestionPool = mode === 'pretest' ? 'unseen' : pool;
    const available = useMemo(() => {
        if (!summary) return 0;
        const decks = summary.byDeck.filter((d) => deckIds.size === 0 || deckIds.has(d.deckId));
        if (effectivePool === 'unseen') return decks.reduce((s, d) => s + d.unseen, 0);
        if (effectivePool === 'incorrect') return decks.reduce((s, d) => s + d.incorrect, 0);
        if (effectivePool === 'flagged') return summary.flagged;
        return decks.reduce((s, d) => s + d.total, 0);
    }, [summary, deckIds, effectivePool]);

    const toggle = (set: Set<string>, id: string, apply: (s: Set<string>) => void) => {
        const next = new Set(set);
        if (next.has(id)) next.delete(id); else next.add(id);
        apply(next);
    };

    const start = async () => {
        if (!userId) return;
        setStarting(true);
        try {
            const questions = await window.electronAPI.questions.buildBlock(userId, {
                deckIds: deckIds.size > 0 ? [...deckIds] : null,
                systemKeys: systemKeys.size > 0 ? [...systemKeys] : null,
                pool: effectivePool,
                limit: Math.max(1, Math.min(MAX_BLOCK_SIZE, count)),
            });
            if (questions.length === 0) {
                showToast(t('questions.none_match'), 'error');
                return;
            }
            setRunning({ questions, mode, blockId: crypto.randomUUID(), secondsPerQuestion: clampSecondsPerQuestion(secondsPerQ) });
        } catch {
            showToast(t('questions.action_failed'), 'error');
        } finally {
            setStarting(false);
        }
    };

    if (running) {
        return (
            <div className="qb-page qb-page--block">
                <QuestionBlock
                    key={running.blockId}
                    questions={running.questions}
                    mode={running.mode}
                    blockId={running.blockId}
                    secondsPerQuestion={running.secondsPerQuestion}
                    deckName={deckLabel}
                    systemLabel={systemLabel}
                    onExit={() => {
                        setRunning(null);
                        void qc.invalidateQueries({ queryKey: questionKeys.all });
                    }}
                />
            </div>
        );
    }

    const active = summary?.active ?? 0;
    const seenPct = active > 0 ? Math.round(((summary?.seen ?? 0) / active) * 100) : 0;

    return (
        <div className="qb-page" data-testid="question-bank-page">
            <div className="qb-page__header">
                <div>
                    <h2><ListChecks size={22} aria-hidden /> {t('questions.title')}</h2>
                    <p className="text-muted">{t('questions.subtitle')}</p>
                </div>
                {active > 0 && (
                    <div className="qb-page__chips">
                        <span className="chip chip-neutral" data-testid="bank-size">{t('questions.bank_size', { count: active })}</span>
                        <span className="chip chip-teal" data-testid="bank-seen">{t('questions.bank_seen', { pct: seenPct })}</span>
                    </div>
                )}
            </div>

            <div className="qb-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={tab === 'practice'} className={`qb-tab${tab === 'practice' ? ' is-active' : ''}`} onClick={() => setTab('practice')} data-testid="tab-practice">
                    {t('questions.tab_practice')}
                </button>
                <button type="button" role="tab" aria-selected={tab === 'drafts'} className={`qb-tab${tab === 'drafts' ? ' is-active' : ''}`} onClick={() => setTab('drafts')} data-testid="tab-drafts">
                    {t('questions.tab_drafts', { count: drafts.length })}
                </button>
                <span className="qb-block__spacer" />
                <Button variant="ghost" size="sm" icon={<Sparkles size={14} />} onClick={() => navigate('/documents')} data-testid="generate-questions">
                    {t('questions.generate_cta')}
                </Button>
            </div>

            {tab === 'drafts' ? (
                drafts.length === 0 ? (
                    <div className="qb-empty"><p>{t('questions.no_drafts')}</p></div>
                ) : (
                    userId && <QuestionDraftReviewContainer userId={userId} drafts={drafts} />
                )
            ) : active === 0 ? (
                <div className="qb-empty" data-testid="bank-empty">
                    <ListChecks size={36} aria-hidden />
                    <h3>{t('questions.empty_title')}</h3>
                    <p>{t('questions.empty_desc')}</p>
                    <div className="qb-empty__actions">
                        <Button variant="primary" icon={<Sparkles size={16} />} onClick={() => navigate('/documents')}>{t('questions.generate_cta')}</Button>
                        {drafts.length > 0 && (
                            <Button variant="secondary" onClick={() => setTab('drafts')}>{t('questions.review_drafts_cta', { count: drafts.length })}</Button>
                        )}
                    </div>
                </div>
            ) : (
                <div className="qb-setup" data-testid="block-setup">
                    <section>
                        <h4 className="qb-setup__label">{t('questions.mode_label')}</h4>
                        <div className="qb-modes" role="radiogroup" aria-label={t('questions.mode_label')}>
                            {MODES.map(({ mode: m, icon: Icon }) => (
                                <button
                                    key={m}
                                    type="button"
                                    role="radio"
                                    aria-checked={mode === m}
                                    className={`qb-mode${mode === m ? ' is-active' : ''}`}
                                    onClick={() => setMode(m)}
                                    data-testid={`mode-${m}`}
                                >
                                    <Icon size={18} aria-hidden />
                                    <span className="qb-mode__name">{t(`questions.mode_${m}`)}</span>
                                    <span className="qb-mode__desc">{t(`questions.mode_${m}_desc`)}</span>
                                </button>
                            ))}
                        </div>
                        {mode === 'pretest' && <p className="qb-setup__note" data-testid="pretest-framing">{t('questions.pretest_framing')}</p>}
                    </section>

                    <section>
                        <h4 className="qb-setup__label">{t('questions.decks_label')}</h4>
                        <div className="ai-format-picker__pills" role="group" aria-label={t('questions.decks_label')}>
                            {(summary?.byDeck ?? []).map((d) => (
                                <button
                                    key={d.deckId}
                                    type="button"
                                    className={`ai-format-pill${deckIds.has(d.deckId) ? ' ai-format-pill--active' : ''}`}
                                    aria-pressed={deckIds.has(d.deckId)}
                                    onClick={() => toggle(deckIds, d.deckId, setDeckIds)}
                                >
                                    {d.deckName} <span className="qb-pill-count">{d.total}</span>
                                </button>
                            ))}
                        </div>
                        <p className="qb-setup__hint">{deckIds.size === 0 ? t('questions.all_decks_hint') : t('questions.some_decks_hint', { count: deckIds.size })}</p>
                    </section>

                    {(summary?.bySystem.length ?? 0) > 0 && (
                        <section>
                            <h4 className="qb-setup__label">{t('questions.systems_label')}</h4>
                            <div className="ai-format-picker__pills" role="group" aria-label={t('questions.systems_label')}>
                                {summary!.bySystem.map((s) => (
                                    <button
                                        key={s.systemKey}
                                        type="button"
                                        className={`ai-format-pill${systemKeys.has(s.systemKey) ? ' ai-format-pill--active' : ''}`}
                                        aria-pressed={systemKeys.has(s.systemKey)}
                                        onClick={() => toggle(systemKeys, s.systemKey, setSystemKeys)}
                                    >
                                        {s.label} <span className="qb-pill-count">{s.total}</span>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}

                    <section className="qb-setup__row">
                        <Select
                            label={t('questions.pool_label')}
                            value={effectivePool}
                            disabled={mode === 'pretest'}
                            onChange={(e) => setPool(e.target.value as QuestionPool)}
                            options={(['all', 'unseen', 'incorrect', 'flagged'] as const).map((p) => ({ value: p, label: t(`questions.pool_${p}`) }))}
                            data-testid="pool-select"
                        />
                        <Input
                            type="number"
                            label={t('questions.count_label')}
                            min={1}
                            max={MAX_BLOCK_SIZE}
                            value={count}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCount(Math.max(1, Math.min(MAX_BLOCK_SIZE, Number(e.target.value) || 1)))}
                            data-testid="block-count"
                        />
                        {mode === 'exam' && (
                            <Input
                                type="number"
                                label={t('questions.seconds_label')}
                                min={20}
                                max={600}
                                value={secondsPerQ}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSecondsPerQ(Number(e.target.value) || DEFAULT_SECONDS_PER_QUESTION)}
                                data-testid="block-seconds"
                            />
                        )}
                    </section>

                    <div className="qb-setup__start">
                        <span className="text-muted" data-testid="block-available">{t('questions.available', { count: available })}</span>
                        <Button
                            variant="primary"
                            icon={<Play size={16} />}
                            onClick={() => void start()}
                            isLoading={starting}
                            disabled={available === 0}
                            data-testid="start-block"
                        >
                            {mode === 'exam'
                                ? t('questions.start_timed', { count: Math.min(count, available), minutes: Math.ceil((Math.min(count, available) * clampSecondsPerQuestion(secondsPerQ)) / 60) })
                                : t('questions.start_block', { count: Math.min(count, available) })}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
