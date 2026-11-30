import { useCallback, useEffect, useRef, useState } from 'react';
import { Info, Lightbulb, Loader2, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NoteSource } from '@sekel/db';
import type { CardExplanation, ExplainErrorCode } from '../../types/electron';
import SourcePanel from '../Source/SourcePanel';
import {
    EXPLAIN_ERROR_KEY, PROVENANCE_LABEL_KEY, explanationProvenance, isRetryableExplainError, maxExplainStep,
    type ExplainStep,
} from '../../lib/explainCard';
import { shortcutKeys } from '../../lib/shortcuts';
import './ExplainPanel.css';

export interface ExplainPanelProps {
    noteId: string;
    question: string;
    answer: string;
    /** The card's stored source link (SEKEL-165), or null. */
    source: NoteSource | null;
    /** Answer key terms to highlight in the source excerpt. */
    terms: string[];
    /** How far the learner has asked to go: 1 hint · 2 explanation · 3 source. */
    step: ExplainStep;
    onStep: (step: ExplainStep) => void;
    onClose: () => void;
}

type Fetch =
    | { status: 'loading' }
    | { status: 'ready'; result: CardExplanation; cached: boolean }
    | { status: 'error'; code: ExplainErrorCode };

/**
 * "Why?" after a miss (SEKEL-171): graduated help in a side panel. Opens at a
 * one-line hint; the explanation and the card's source passage come only when
 * asked for (Y, or the buttons). One AI call answers both text steps and is
 * cached per note, so a repeated miss costs nothing.
 */
export default function ExplainPanel({ noteId, question, answer, source, terms, step, onStep, onClose }: ExplainPanelProps) {
    const { t, i18n } = useTranslation();
    const locale = i18n?.resolvedLanguage ?? i18n?.language ?? 'en';
    const [state, setState] = useState<Fetch>({ status: 'loading' });
    const requestRef = useRef(0);
    const hasSource = !!source?.source_excerpt;
    const lastStep = maxExplainStep(hasSource);
    const yKey = shortcutKeys('explain')?.join(' ') ?? 'Y';

    const load = useCallback((regenerate: boolean) => {
        const id = ++requestRef.current;
        setState({ status: 'loading' });
        const explain = window.electronAPI?.explainCard;
        if (typeof explain !== 'function') {
            setState({ status: 'error', code: 'unavailable' });
            return;
        }
        explain({ noteId, question, answer, locale, regenerate })
            .then((out) => {
                if (id !== requestRef.current) return;
                setState(out.ok ? { status: 'ready', result: out.result, cached: out.cached } : { status: 'error', code: out.code });
            })
            .catch(() => {
                if (id === requestRef.current) setState({ status: 'error', code: 'error' });
            });
    }, [noteId, question, answer, locale]);

    useEffect(() => {
        load(false);
        return () => { requestRef.current++; };
    }, [load]);

    const provenance = state.status === 'ready' ? explanationProvenance(state.result) : null;

    return (
        <aside className="explain-panel" aria-label={t('explain.title')} data-testid="explain-panel" data-step={step}>
            <div className="explain-panel__head">
                <Lightbulb size={15} aria-hidden="true" />
                <span className="explain-panel__title">{t('explain.title')}</span>
                <span
                    className="explain-panel__privacy"
                    title={t('explain.privacy_tooltip')}
                    aria-label={t('explain.privacy_tooltip')}
                    data-testid="explain-privacy"
                >
                    <Info size={13} />
                </span>
                <button type="button" className="explain-panel__close" onClick={onClose} aria-label={t('explain.close')}>
                    <X size={14} />
                </button>
            </div>

            {/* Step 1 — hint (and the provenance label for everything the AI wrote) */}
            <section className="explain-step" data-testid="explain-step-hint">
                <h3 className="explain-step__title">{t('explain.step_hint')}</h3>
                {state.status === 'loading' && (
                    <p className="explain-panel__loading" role="status" data-testid="explain-loading">
                        <Loader2 size={14} className="explain-spin" aria-hidden="true" /> {t('explain.loading')}
                    </p>
                )}
                {state.status === 'error' && (
                    <div className="explain-panel__error" role="alert" data-testid="explain-error" data-code={state.code}>
                        <p>{t(EXPLAIN_ERROR_KEY[state.code])}</p>
                        {isRetryableExplainError(state.code) && (
                            <button type="button" className="explain-link" onClick={() => load(false)} data-testid="explain-retry">
                                {t('explain.retry')}
                            </button>
                        )}
                    </div>
                )}
                {state.status === 'ready' && provenance && (
                    <>
                        <p
                            className={`explain-label explain-label--${provenance}`}
                            data-testid="explain-label"
                            data-provenance={provenance}
                        >
                            {t(PROVENANCE_LABEL_KEY[provenance], { doc: source?.source_doc_name || t('source.unknown_doc') })}
                        </p>
                        <p className="explain-step__text" data-testid="explain-hint">{state.result.hint}</p>
                    </>
                )}
            </section>

            {/* Step 2 — the explanation (same AI answer, shown on request) */}
            <section className="explain-step" data-testid="explain-step-explain">
                {step >= 2 ? (
                    <>
                        <h3 className="explain-step__title">{t('explain.step_explain')}</h3>
                        {state.status === 'ready' ? (
                            <>
                                {provenance === 'not_covered' && state.result.unsupported_reason && (
                                    <p className="explain-step__reason" data-testid="explain-reason">
                                        {t('explain.reason', { reason: state.result.unsupported_reason })}
                                    </p>
                                )}
                                <p className="explain-step__text" data-testid="explain-explanation">{state.result.explanation}</p>
                            </>
                        ) : state.status === 'loading' ? null : (
                            <p className="explain-step__muted">{t('explain.explain_unavailable')}</p>
                        )}
                    </>
                ) : (
                    <button
                        type="button"
                        className="explain-next"
                        onClick={() => onStep(2)}

                        data-testid="explain-next-explain"
                    >
                        {t('explain.step_explain')} <span className="kbd">{yKey}</span>
                    </button>
                )}
            </section>

            {/* Step 3 — the card's own source passage (SEKEL-165), no AI involved */}
            {lastStep === 3 && (
                <section className="explain-step" data-testid="explain-step-source">
                    {step >= 3 && source ? (
                        <>
                            <h3 className="explain-step__title">{t('explain.step_source')}</h3>
                            <SourcePanel
                                variant="inline"
                                docName={source.source_doc_name}
                                sourceRef={source.source_ref}
                                excerpt={source.source_excerpt}
                                terms={terms}
                            />
                        </>
                    ) : (
                        <button
                            type="button"
                            className="explain-next"
                            onClick={() => onStep(3)}
                            data-testid="explain-next-source"
                        >
                            {t('explain.step_source')} {step === 2 && <span className="kbd">{yKey}</span>}
                        </button>
                    )}
                </section>
            )}

            {state.status === 'ready' && (
                <div className="explain-panel__foot">
                    {state.cached && <span className="explain-panel__cached" data-testid="explain-cached">{t('explain.cached')}</span>}
                    <button type="button" className="explain-link" onClick={() => load(true)} data-testid="explain-regenerate">
                        <RefreshCw size={12} aria-hidden="true" /> {t('explain.regenerate')}
                    </button>
                </div>
            )}
        </aside>
    );
}
