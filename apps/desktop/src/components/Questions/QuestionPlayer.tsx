import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X, FileText, Flag } from 'lucide-react';
import type { Question } from '@sekel/db';
import { choiceLetter } from '../../lib/questionSession';
import { keyTerms } from '../../lib/textTerms';
import SourcePanel from '../Source/SourcePanel';

export interface QuestionPlayerProps {
    question: Question;
    chosen: number | null;
    /** Mark right / wrong and show the explanation and per-option rationale. */
    showFeedback: boolean;
    /** Options can be picked (false once a tutor answer is in, or when reviewing). */
    selectable: boolean;
    onSelect?: (choice: number) => void;
    flagged?: boolean;
    /** "Question 3 of 10". */
    positionLabel?: string;
    /** Extra content under the feedback (miss → card actions). */
    footer?: ReactNode;
}

/**
 * One multiple-choice question (SEKEL-172): the stem, lettered options, and —
 * when feedback is on — the correct option marked, the learner's wrong pick
 * marked, a one-line rationale under every option, the explanation, and the
 * passage it was written from.
 */
export default function QuestionPlayer({
    question, chosen, showFeedback, selectable, onSelect, flagged = false, positionLabel, footer,
}: QuestionPlayerProps) {
    const { t } = useTranslation();
    const [showSource, setShowSource] = useState(false);
    const correct = chosen !== null && chosen === question.correct_index;
    const terms = useMemo(() => keyTerms(question.choices[question.correct_index] ?? ''), [question]);

    return (
        <div className="qb-player" data-testid="question-player">
            <div className="qb-player__meta">
                {positionLabel && <span className="qb-player__pos">{positionLabel}</span>}
                {question.difficulty && (
                    <span className="chip chip-neutral">{t(`questions.difficulty_${question.difficulty}`)}</span>
                )}
                {flagged && (
                    <span className="chip chip-amber" data-testid="question-flagged"><Flag size={11} aria-hidden /> {t('questions.flagged')}</span>
                )}
            </div>
            <p className="qb-player__stem" data-testid="question-stem">{question.stem}</p>
            <div className="qb-choices" role="radiogroup" aria-label={t('questions.choices_aria')}>
                {question.choices.map((c, i) => {
                    const isPicked = chosen === i;
                    const isRight = showFeedback && i === question.correct_index;
                    const isWrongPick = showFeedback && isPicked && i !== question.correct_index;
                    const cls = [
                        'qb-choice',
                        isPicked ? 'is-picked' : '',
                        isRight ? 'is-correct' : '',
                        isWrongPick ? 'is-wrong' : '',
                    ].filter(Boolean).join(' ');
                    return (
                        <div key={i} className="qb-choice-wrap">
                            <button
                                type="button"
                                role="radio"
                                aria-checked={isPicked}
                                className={cls}
                                disabled={!selectable}
                                onClick={() => onSelect?.(i)}
                                data-testid={`choice-${i}`}
                            >
                                <span className="qb-choice__letter" aria-hidden>{choiceLetter(i)}</span>
                                <span className="qb-choice__text">{c}</span>
                                {isRight && <Check size={16} className="qb-choice__mark" aria-label={t('questions.correct_answer')} />}
                                {isWrongPick && <X size={16} className="qb-choice__mark" aria-label={t('questions.your_answer')} />}
                            </button>
                            {showFeedback && question.rationales?.[i] && (
                                <p className="qb-choice__rationale" data-testid={`rationale-${i}`}>{question.rationales[i]}</p>
                            )}
                        </div>
                    );
                })}
            </div>

            {showFeedback && (
                <div className={`qb-feedback ${correct ? 'is-correct' : 'is-wrong'}`} data-testid="question-feedback" role="status">
                    <strong className="qb-feedback__verdict">
                        {chosen === null
                            ? t('questions.unanswered')
                            : correct ? t('questions.correct') : t('questions.incorrect', { letter: choiceLetter(question.correct_index) })}
                    </strong>
                    {question.explanation && <p className="qb-feedback__explanation" data-testid="question-explanation">{question.explanation}</p>}
                    {question.source_doc_name && (
                        <button
                            type="button"
                            className="draft-row__source-btn"
                            onClick={() => setShowSource((v) => !v)}
                            aria-expanded={showSource}
                            data-testid="question-source-toggle"
                        >
                            <FileText size={12} /> {showSource ? t('source.hide') : t('source.show')}
                        </button>
                    )}
                    {showSource && (
                        <div className="qb-feedback__source">
                            <SourcePanel
                                variant="inline"
                                docName={question.source_doc_name}
                                sourceRef={question.source_ref}
                                excerpt={question.source_excerpt}
                                terms={terms}
                            />
                        </div>
                    )}
                    {footer}
                </div>
            )}
        </div>
    );
}
