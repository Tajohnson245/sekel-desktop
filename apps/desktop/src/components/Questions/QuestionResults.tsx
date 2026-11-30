import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import {
    formatDuration, isCorrect, scoredItems, summarizeSession, type BreakdownRow, type SessionState,
} from '../../lib/questionSession';
import { Button } from '../UI';
import QuestionPlayer from './QuestionPlayer';
import MissToCard from './MissToCard';

type Filter = 'all' | 'incorrect' | 'flagged';

function Breakdown({ title, rows, testId }: { title: string; rows: BreakdownRow[]; testId: string }) {
    if (rows.length === 0) return null;
    return (
        <div className="qb-results__breakdown" data-testid={testId}>
            <h4>{title}</h4>
            <ul>
                {rows.map((r) => {
                    const p = Math.round((r.correct / r.total) * 100);
                    return (
                        <li key={r.key}>
                            <span className="qb-results__label" title={r.label}>{r.label}</span>
                            <span className="qb-results__track"><span className="qb-results__fill" style={{ width: `${p}%` }} /></span>
                            <span className="qb-results__value">{r.correct}/{r.total}</span>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

/**
 * End of a block (SEKEL-172): score, time, by-deck / by-system breakdown and
 * a review of every question with its explanation and rationales (incorrect
 * ones offer miss → card). In exam mode this is the first time right / wrong
 * is shown.
 */
export default function QuestionResults({ state, deckName, systemLabel, onExit }: {
    state: SessionState;
    deckName: (id: string) => string;
    systemLabel: (key: string) => string;
    onExit: () => void;
}) {
    const { t } = useTranslation();
    const summary = useMemo(() => summarizeSession(state, { deck: deckName, system: systemLabel }), [state, deckName, systemLabel]);
    const [filter, setFilter] = useState<Filter>(() => (summary.correct < summary.total ? 'incorrect' : 'all'));
    const items = scoredItems(state);
    const shown = items.filter((it) => (filter === 'incorrect' ? !isCorrect(it) : filter === 'flagged' ? it.flagged : true));
    const incorrectCount = items.filter((it) => !isCorrect(it)).length;
    const flaggedCount = items.filter((it) => it.flagged).length;

    return (
        <div className="qb-results" data-testid="question-results">
            <div className="qb-results__head">
                <div>
                    <h3>{t(`questions.results_title_${state.mode}`)}</h3>
                    {state.mode === 'pretest' && <p className="text-muted" data-testid="pretest-results-note">{t('questions.pretest_results_note')}</p>}
                </div>
                <Button variant="secondary" icon={<ArrowLeft size={16} />} onClick={onExit} data-testid="results-exit">
                    {t('questions.back_to_bank')}
                </Button>
            </div>

            <div className="qb-results__stats">
                <div className="qb-stat" data-testid="results-score">
                    <span className="qb-stat__value">{summary.scorePct === null ? '--' : `${summary.scorePct}%`}</span>
                    <span className="qb-stat__label">{t('questions.score_label', { correct: summary.correct, total: summary.total })}</span>
                </div>
                <div className="qb-stat" data-testid="results-time">
                    <span className="qb-stat__value">{formatDuration(summary.totalMs)}</span>
                    <span className="qb-stat__label">{t('questions.time_label', { avg: summary.avgMs === null ? '--' : formatDuration(summary.avgMs) })}</span>
                </div>
                {state.mode === 'exam' && summary.answered < summary.total && (
                    <div className="qb-stat">
                        <span className="qb-stat__value">{summary.total - summary.answered}</span>
                        <span className="qb-stat__label">{t('questions.omitted_label')}</span>
                    </div>
                )}
            </div>

            <div className="qb-results__breakdowns">
                <Breakdown title={t('questions.by_system')} rows={summary.bySystem} testId="results-by-system" />
                <Breakdown title={t('questions.by_deck')} rows={summary.byDeck} testId="results-by-deck" />
            </div>

            <div className="qb-results__review">
                <div className="qb-results__filters" role="group" aria-label={t('questions.review_filter')}>
                    {([
                        ['incorrect', t('questions.review_incorrect', { count: incorrectCount })],
                        ['flagged', t('questions.review_flagged', { count: flaggedCount })],
                        ['all', t('questions.review_all', { count: items.length })],
                    ] as const).map(([k, label]) => (
                        <button
                            key={k}
                            type="button"
                            className={`calibration__range${filter === k ? ' is-active' : ''}`}
                            aria-pressed={filter === k}
                            onClick={() => setFilter(k)}
                            data-testid={`review-filter-${k}`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                {shown.length === 0 ? (
                    <p className="text-muted">{t('questions.review_none')}</p>
                ) : (
                    <ol className="qb-results__list">
                        {shown.map((it) => (
                            <li key={it.question.id} className="qb-results__item" data-testid="review-item">
                                <QuestionPlayer
                                    question={it.question}
                                    chosen={it.chosen}
                                    showFeedback
                                    selectable={false}
                                    flagged={it.flagged}
                                    positionLabel={t('questions.position', { n: state.items.indexOf(it) + 1, total: state.items.length })}
                                    footer={!isCorrect(it) ? <MissToCard question={it.question} /> : undefined}
                                />
                            </li>
                        ))}
                    </ol>
                )}
            </div>
        </div>
    );
}
