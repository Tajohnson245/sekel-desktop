import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Flag, Clock, Square } from 'lucide-react';
import type { Question, QuestionMode } from '@sekel/db';
import {
    changedFlags, choiceFromKey, createSession, feedbackVisible, formatDuration, isCorrect, newAttempts,
    reduceSession, remainingMs, type SessionAction, type SessionState,
} from '../../lib/questionSession';
import { isTypingTarget } from '../../lib/shortcuts';
import { useAuthStore } from '../../stores/authStore';
import { useRecordAttempts } from '../../hooks/useQuestions';
import { Button } from '../UI';
import QuestionPlayer from './QuestionPlayer';
import QuestionResults from './QuestionResults';
import MissToCard from './MissToCard';

export interface QuestionBlockProps {
    questions: Question[];
    mode: QuestionMode;
    blockId: string;
    secondsPerQuestion?: number;
    deckName: (id: string) => string;
    systemLabel: (key: string) => string;
    onExit: () => void;
    /** Test hook: the clock. */
    now?: () => number;
    /** Test hook: persist attempts somewhere else. */
    onAttempts?: (attempts: ReturnType<typeof newAttempts>) => void;
}

/**
 * Runs one block of questions (SEKEL-172) in tutor, timed exam or pretest
 * mode. Keyboard: 1–5 / A–E pick, Enter submits (and moves on after
 * feedback), N next, P previous (exam), F flag. Attempts are saved as they
 * happen (tutor / pretest) or when the block ends (exam).
 */
export default function QuestionBlock({
    questions, mode, blockId, secondsPerQuestion, deckName, systemLabel, onExit, now = Date.now, onAttempts,
}: QuestionBlockProps) {
    const { t } = useTranslation();
    const userId = useAuthStore((s) => s.user?.id);
    const record = useRecordAttempts();
    const [state, setState] = useState<SessionState>(() => createSession(questions, mode, now(), { blockId, secondsPerQuestion }));
    const stateRef = useRef(state);
    const [, forceTick] = useState(0);

    const act = useCallback((a: SessionAction) => {
        const prev = stateRef.current;
        const next = reduceSession(prev, a);
        if (next === prev) return;
        stateRef.current = next;
        setState(next);
        const attempts = newAttempts(prev, next);
        if (attempts.length > 0) {
            if (onAttempts) onAttempts(attempts);
            else record.mutate(attempts);
        }
        if (prev.phase !== 'done' && next.phase === 'done' && userId) {
            for (const f of changedFlags(next)) {
                void window.electronAPI.questions?.setFlag(userId, f.id, f.flagged).catch(() => undefined);
            }
        }
    }, [onAttempts, record, userId]);

    // Exam clock: a tick a second ends the block on time and redraws the timer.
    useEffect(() => {
        if (state.deadline === null || state.phase === 'done') return;
        const id = setInterval(() => {
            act({ type: 'tick', now: now() });
            forceTick((n) => n + 1);
        }, 1000);
        return () => clearInterval(id);
    }, [state.deadline, state.phase, act, now]);

    const item = state.items[state.index];
    const showFeedback = feedbackVisible(state, state.index);
    const selectable = state.phase === 'answering' && (mode === 'exam' || !item?.submitted);

    useEffect(() => {
        if (state.phase === 'done') return;
        const onKey = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
            if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
            if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
            const s = stateRef.current;
            const cur = s.items[s.index];
            const k = e.key;
            const choice = choiceFromKey(k, cur.question.choices.length);
            if (choice !== null && s.phase === 'answering') {
                e.preventDefault();
                act({ type: 'select', choice });
                return;
            }
            if (k === 'Enter') {
                e.preventDefault();
                if (s.phase === 'feedback') act({ type: 'next', now: now() });
                else act({ type: 'submit', now: now() });
            } else if (k === 'n' || k === 'N' || k === 'ArrowRight') {
                e.preventDefault();
                act({ type: 'next', now: now() });
            } else if ((k === 'p' || k === 'P' || k === 'ArrowLeft') && s.mode === 'exam') {
                e.preventDefault();
                act({ type: 'prev', now: now() });
            } else if (k === 'f' || k === 'F') {
                e.preventDefault();
                act({ type: 'toggleFlag' });
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [state.phase, act, now]);

    const answeredCount = useMemo(() => state.items.filter((it) => it.chosen !== null).length, [state.items]);

    if (state.phase === 'done') {
        return (
            <QuestionResults
                state={state}
                deckName={deckName}
                systemLabel={systemLabel}
                onExit={onExit}
            />
        );
    }

    const left = remainingMs(state, now());
    const isLast = state.index === state.items.length - 1;
    const wrong = showFeedback && !isCorrect(item);

    return (
        <div className={`qb-block qb-block--${mode}`} data-testid="question-block" data-mode={mode}>
            <div className="qb-block__bar">
                <span className={`chip ${mode === 'exam' ? 'chip-violet' : mode === 'pretest' ? 'chip-amber' : 'chip-teal'}`} data-testid="block-mode">
                    {t(`questions.mode_${mode}`)}
                </span>
                {mode === 'exam' && (
                    <span className="qb-block__answered">{t('questions.answered_of', { answered: answeredCount, total: state.items.length })}</span>
                )}
                <span className="qb-block__spacer" />
                {left !== null && (
                    <span className={`qb-block__timer${left < 60_000 ? ' is-low' : ''}`} data-testid="block-timer" aria-label={t('questions.time_left')}>
                        <Clock size={14} aria-hidden /> {formatDuration(left)}
                    </span>
                )}
                <Button
                    variant={item.flagged ? 'primary' : 'ghost'}
                    size="sm"
                    icon={<Flag size={14} />}
                    onClick={() => act({ type: 'toggleFlag' })}
                    aria-pressed={item.flagged}
                    title={`${t('questions.flag')} (F)`}
                    data-testid="flag-question"
                >
                    {item.flagged ? t('questions.flagged') : t('questions.flag')}
                </Button>
                <Button variant="ghost" size="sm" icon={<Square size={14} />} onClick={() => act({ type: 'finish', now: now() })} data-testid="finish-block">
                    {mode === 'exam' ? t('questions.finish_block') : t('questions.end_block')}
                </Button>
            </div>

            {mode === 'pretest' && state.index === 0 && !item.submitted && (
                <p className="qb-block__pretest-note" data-testid="pretest-banner">{t('questions.pretest_banner')}</p>
            )}

            {mode === 'exam' && (
                <nav className="qb-nav" aria-label={t('questions.navigator')}>
                    {state.items.map((it, i) => (
                        <button
                            key={it.question.id}
                            type="button"
                            className={`qb-nav__item${i === state.index ? ' is-current' : ''}${it.chosen !== null ? ' is-answered' : ''}${it.flagged ? ' is-flagged' : ''}`}
                            onClick={() => act({ type: 'goto', index: i, now: now() })}
                            aria-current={i === state.index ? 'true' : undefined}
                            aria-label={t('questions.go_to', { n: i + 1 })}
                        >
                            {i + 1}
                        </button>
                    ))}
                </nav>
            )}

            <QuestionPlayer
                question={item.question}
                chosen={item.chosen}
                showFeedback={showFeedback}
                selectable={selectable}
                onSelect={(choice) => act({ type: 'select', choice })}
                flagged={item.flagged}
                positionLabel={t('questions.position', { n: state.index + 1, total: state.items.length })}
                footer={wrong ? <MissToCard question={item.question} /> : undefined}
            />

            <div className="qb-block__actions">
                {mode === 'exam' && (
                    <Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => act({ type: 'prev', now: now() })} disabled={state.index === 0}>
                        {t('questions.previous')}
                    </Button>
                )}
                <span className="qb-block__spacer" />
                {state.phase === 'feedback' ? (
                    <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => act({ type: 'next', now: now() })} data-testid="next-question">
                        {isLast ? t('questions.see_results') : t('questions.next')}
                    </Button>
                ) : mode === 'exam' && isLast ? (
                    <Button variant="primary" onClick={() => act({ type: 'finish', now: now() })} data-testid="finish-block-bottom">
                        {t('questions.finish_block')}
                    </Button>
                ) : (
                    <Button
                        variant="primary"
                        onClick={() => act({ type: 'submit', now: now() })}
                        disabled={item.chosen === null}
                        data-testid="submit-answer"
                    >
                        {mode === 'exam' ? t('questions.confirm_next') : t('questions.submit')}
                    </Button>
                )}
            </div>
            <p className="qb-block__keys" aria-hidden="true">
                <span><span className="kbd">1</span>–<span className="kbd">5</span> / <span className="kbd">A</span>–<span className="kbd">E</span> {t('questions.keys.pick')}</span>
                <span><span className="kbd">Enter</span> {t('questions.keys.submit')}</span>
                <span><span className="kbd">N</span> {t('questions.keys.next')}</span>
                {mode === 'exam' && <span><span className="kbd">P</span> {t('questions.keys.prev')}</span>}
                <span><span className="kbd">F</span> {t('questions.keys.flag')}</span>
            </p>
        </div>
    );
}
