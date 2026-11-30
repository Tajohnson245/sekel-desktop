import { useState, useMemo, useEffect, useRef } from 'react';
import { Sparkles, CheckCircle, Inbox, ChevronDown, ChevronUp, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGenerateCards, type GeneratedCard, type AIGenerationOptions } from '../../hooks/useAI';
import type { AIProgress } from '../../types/electron';
import { useSaveDrafts, useDrafts } from '../../hooks/useDrafts';
import { useDecks } from '../../hooks/useDecks';
import DeckEditor from '../Deck/DeckEditor';
import { Button, Input, Select, useToast } from '../UI';
import { buildCardSource, chunkStarts, type SourceChunk } from '../../lib/sourceLink';
import { toPlainText } from '../../lib/textTerms';
import DraftReviewContainer from '../Drafts/DraftReviewContainer';
import { GenerationScreen, InlineGenerationProgress, stageLabelKey } from './GenerationProgress';
import { useExamProfile } from '../../hooks/useExamProfile';
import { useQuestionDrafts, useSaveQuestions } from '../../hooks/useQuestions';
import { generatedToInserts } from '../../lib/questionDrafts';
import { chunkText } from '../../lib/textChunker';
import QuestionDraftReviewContainer from '../Questions/QuestionDraftReviewContainer';
import './AICardGenerator.css';

/**
 * A modest default: a small, high-yield set the user actually reviews, with
 * "Generate more" for the rest (SEKEL-165). Hundreds of cards at once is how
 * AI decks get "flooded with low-yield cards".
 */
export const DEFAULT_GENERATION_COUNT = 20;
/** Per-run ceiling; more comes from "Generate more", one reviewed batch at a time. */
export const MAX_GENERATION_COUNT = 100;
/** Question-bank MCQs (SEKEL-172): a small reviewed batch by default; at most 30 per run. */
export const DEFAULT_QUESTION_COUNT = 5;
export const MAX_QUESTION_COUNT = 30;

// All card formats supported by the generation pipeline. Exported so the
// one-shot pipeline in DocumentsPage can pass the full mix as a default.
export const ALL_CARD_FORMATS: AIGenerationOptions['cardFormats'] = [
    'basic',
    'cloze',
    'reversed',
    'true-false',
    'compare-contrast',
    'multiple-choice',
];

interface AICardGeneratorProps {
    extractedText: string;
    userId: string;
    onComplete: () => void;
    initialDeckId?: string;
    contextSummary?: string;
    /** Pre-computed chunks from the upload page so we don't re-chunk on Generate. */
    contextChunks?: Array<{ id: number; text: string }>;
    estimatedCardCount?: number;
    /** When true, generation fires automatically on first mount. */
    autoStart?: boolean;
    /** Formats to preselect (used with autoStart). Defaults to all 6 when autoStart=true. */
    defaultFormats?: AIGenerationOptions['cardFormats'];
    /** Initial card count from the upload-page preflight settings. Overrides the default. */
    initialCardCount?: number;
    /** Shows a Cancel button on the first-generation loading screen. The result of the in-flight run is discarded. */
    onCancel?: () => void;
    /** Extra line on the first-generation loading screen (e.g. files that failed to parse). */
    loadingNote?: string;
    /**
     * Every chunk of the uploaded material in document order (before chapter
     * filtering) — used to name the document each card's chunk belongs to.
     */
    sourceChunks?: SourceChunk[];
    /** Names of the uploaded documents / videos. */
    sourceDocNames?: string[];
    /** Also write question-bank MCQs (SEKEL-172). */
    defaultIncludeQuestions?: boolean;
    initialQuestionCount?: number;
}

export default function AICardGenerator({ extractedText, contextSummary, contextChunks, estimatedCardCount, userId, onComplete, initialDeckId, autoStart = false, defaultFormats, initialCardCount, onCancel, loadingNote, sourceChunks, sourceDocNames, defaultIncludeQuestions = false, initialQuestionCount }: AICardGeneratorProps) {
    const { t, i18n } = useTranslation();
    const { showToast } = useToast();
    // Data hooks
    const { data: decks = [] } = useDecks();
    const generateCards = useGenerateCards();
    const saveDrafts = useSaveDrafts();
    const { data: allDrafts = [], isFetching: draftsFetching } = useDrafts();
    const { data: examProfile } = useExamProfile();
    const saveQuestions = useSaveQuestions();
    const { data: allQuestionDrafts = [] } = useQuestionDrafts();
    const [includeQuestions, setIncludeQuestions] = useState(defaultIncludeQuestions);
    const [questionCount, setQuestionCount] = useState(() => Math.max(1, Math.min(MAX_QUESTION_COUNT, initialQuestionCount ?? DEFAULT_QUESTION_COUNT)));
    const [runQuestionIds, setRunQuestionIds] = useState<Set<string>>(new Set());
    const runQuestions = useMemo(() => allQuestionDrafts.filter((q) => runQuestionIds.has(q.id)), [allQuestionDrafts, runQuestionIds]);

    // Every generated card is saved as a draft right away (SEKEL-165), so a
    // run survives navigation and is reviewed on this same screen. This run's
    // drafts are the ones whose ids we saved.
    const [runDraftIds, setRunDraftIds] = useState<Set<string>>(new Set());
    const runDrafts = useMemo(() => allDrafts.filter((d) => runDraftIds.has(d.id)), [allDrafts, runDraftIds]);
    const [selectedDeckId, setSelectedDeckId] = useState<string>(initialDeckId || '');
    // initialCardCount comes from the upload-page preflight settings when
    // present; otherwise a small high-yield default.
    const [cardCount, setCardCount] = useState(() => Math.min(
        initialCardCount ?? Math.min(estimatedCardCount ?? DEFAULT_GENERATION_COUNT, DEFAULT_GENERATION_COUNT),
        MAX_GENERATION_COUNT,
    ));
    const [showDeckEditor, setShowDeckEditor] = useState(false);
    const [hasGenerated, setHasGenerated] = useState(false);
    const [acceptedCount, setAcceptedCount] = useState(0);
    const cancelledRef = useRef(false);
    const [generationStats, setGenerationStats] = useState<{ generated: number; kept: number; filtered: number } | null>(null);
    const [progress, setProgress] = useState<AIProgress | null>(null);

    // Generation options. When autoStart is on, preselect formats so the
    // auto-trigger has a valid set to generate from (canGenerate requires
    // selectedFormats.size > 0).
    const initialFormats = useMemo<Set<AIGenerationOptions['cardFormats'][number]>>(() => {
        if (defaultFormats && defaultFormats.length > 0) return new Set(defaultFormats);
        // Questions only (SEKEL-172): no card formats were picked on purpose.
        if (defaultIncludeQuestions) return new Set();
        if (autoStart) return new Set(ALL_CARD_FORMATS);
        return new Set();
    }, [autoStart, defaultFormats, defaultIncludeQuestions]);
    const [selectedFormats, setSelectedFormats] = useState<Set<AIGenerationOptions['cardFormats'][number]>>(initialFormats);

    // Start in the generating state when the autoStart effect below is about
    // to fire (same conditions), so the very first frame is the loading
    // screen rather than a flash of the settings view.
    const [isGen, setIsGen] = useState(() => autoStart && !!extractedText && (initialFormats.size > 0 || defaultIncludeQuestions));
    const [difficulty, setDifficulty] = useState<AIGenerationOptions['difficulty']>('detailed');
    const [customInstructions, setCustomInstructions] = useState('');

    // Collapsible settings panel — collapsed by default when autoStart is on
    // (the one-shot flow: user just dropped a file, they don't want to see a
    // settings sidebar; show cards first, settings on demand).
    const [settingsExpanded, setSettingsExpanded] = useState(!autoStart);

    const toggleFormat = (fmt: AIGenerationOptions['cardFormats'][number]) => {
        setSelectedFormats((prev) => {
            const next = new Set(prev);
            if (next.has(fmt)) next.delete(fmt);
            else next.add(fmt);
            return next;
        });
    };

    // Subscribe to progress events from the main process for the lifetime of
    // this component. Stays mounted across the whole generation flow, so we
    // never miss an early "chunking" event due to a late subscribe.
    // Guarded so a stale preload bundle (e.g. during dev hot-reload) doesn't
    // crash the section into the error boundary — we just fall back to the
    // indeterminate bar.
    useEffect(() => {
        if (typeof window.electronAPI?.onAIProgress !== 'function') return;
        const off = window.electronAPI.onAIProgress((p) => setProgress(p));
        return off;
    }, []);

    // Auto-fire generation on first mount when the one-shot pipeline mounts
    // us with autoStart. Guarded so re-renders never re-fire. Intentionally
    // empty deps — first-render values are exactly what we want to capture.
    const hasAutoStarted = useRef(false);
    useEffect(() => {
        if (!autoStart || hasAutoStarted.current) return;
        if (!extractedText || (selectedFormats.size === 0 && !includeQuestions)) return;
        hasAutoStarted.current = true;
        void handleGenerate();
    }, []);

    const isGenerating = generateCards.isPending || isGen;

    const deckOptions = useMemo(() => [
        { label: t('ai.create_new_deck'), value: 'new' },
        ...decks.map(d => ({ label: d.name, value: d.id }))
    ], [decks, t]);

    // Source lookup for this material: chunk text by id + which document each
    // chunk starts in. A single upload names every card's source directly.
    const fallbackDocName = sourceDocNames && sourceDocNames.length > 0 ? sourceDocNames.join(', ') : null;
    const sourceIndex = useMemo(() => {
        const byId = new Map<number, SourceChunk>();
        for (const c of contextChunks ?? []) byId.set(c.id, c);
        for (const c of sourceChunks ?? []) if (!byId.has(c.id)) byId.set(c.id, c);
        const single = sourceDocNames?.length === 1 ? sourceDocNames[0] : null;
        return { byId, starts: chunkStarts(sourceChunks ?? contextChunks ?? [], single) };
    }, [contextChunks, sourceChunks, sourceDocNames]);

    // Generation requires at least one format selected.
    const canGenerate = !isGenerating && !!extractedText && (selectedFormats.size > 0 || includeQuestions);

    /**
     * Question-bank MCQs for this material (SEKEL-172), saved as question
     * drafts for the curated review. Returns how many were saved.
     */
    const generateQuestionDrafts = async (more: boolean): Promise<number> => {
        const chunks = contextChunks && contextChunks.length > 0 ? contextChunks : chunkText(extractedText);
        const avoid = more ? runQuestions.slice(0, 40).map((q) => q.stem.slice(0, 200)) : [];
        const examKey = examProfile?.exam_key ?? null;
        const res = await window.electronAPI.questions.generate({
            chunks: chunks.map((c) => ({ id: c.id, text: c.text })),
            count: questionCount,
            locale: i18n.language,
            depth: difficulty,
            examKey,
            avoid,
        });
        if (cancelledRef.current) return 0;
        if (!res.ok) {
            showToast(t(`questions.gen_error_${res.code}`), 'error');
            return 0;
        }
        const inserts = generatedToInserts(res.questions, sourceIndex.byId, sourceIndex.starts, fallbackDocName, examKey);
        const saved = inserts.length > 0 ? await saveQuestions.mutateAsync(inserts) : [];
        setRunQuestionIds((prev) => new Set([...prev, ...saved.map((q) => q.id)]));
        return saved.length;
    };

    // Trigger AI generation. `more` asks for another batch that avoids what
    // this run already produced.
    const handleGenerate = async (more = false) => {
        try {
            setProgress(null);
            setIsGen(true);

            const avoid = more
                ? runDrafts.slice(0, 40).map((d) => `- ${toPlainText(d.front).slice(0, 140)}`).join('\n')
                : '';
            const instructions = [
                customInstructions.trim(),
                avoid ? `Do not repeat these questions, already generated for this material:\n${avoid}` : '',
            ].filter(Boolean).join('\n\n');
            const generationOptions: AIGenerationOptions = {
                cardFormats: Array.from(selectedFormats),
                difficulty,
                customInstructions: instructions || undefined,
            };

            let result: GeneratedCard[] = [];
            let statsResult: { generated: number; kept: number; filtered: number } | null = null;
            const questionsPromise = includeQuestions ? generateQuestionDrafts(more) : Promise.resolve(0);

            if (selectedFormats.size === 0) {
                // Questions only.
            } else if (contextSummary) {
                const response = await window.electronAPI.generateCardsFromContext(
                    contextSummary,
                    extractedText,
                    cardCount,
                    i18n.language,
                    generationOptions,
                    contextChunks,
                );
                result = response.cards;
                statsResult = response.stats;
            } else {
                result = await generateCards.mutateAsync({
                    text: extractedText,
                    count: cardCount,
                    language: i18n.language,
                    options: generationOptions,
                });
            }

            // Cancelled from the loading screen: drop the result silently.
            if (cancelledRef.current) return;

            const inserts = result
                .filter((c) => (c.front ?? '').trim() && (c.back ?? '').trim())
                .map((c) => ({
                    front: c.front,
                    back: c.back,
                    format: c.format ?? null,
                    source: contextSummary ?? null,
                    ...buildCardSource(c, sourceIndex.byId, sourceIndex.starts, fallbackDocName),
                }));
            const saved = inserts.length > 0 ? await saveDrafts.mutateAsync(inserts) : [];
            const savedQuestions = await questionsPromise.catch(() => {
                if (!cancelledRef.current) showToast(t('questions.gen_error_error'), 'error');
                return 0;
            });
            if (cancelledRef.current) return;

            setRunDraftIds((prev) => new Set([...prev, ...saved.map((d) => d.id)]));
            setGenerationStats(statsResult);
            setHasGenerated(true);

            if (saved.length + savedQuestions > 0) {
                window.electronAPI?.notify?.show?.(
                    t('ai.notify_generate_done_title'),
                    t('ai.notify_generate_done_body', { count: saved.length + savedQuestions }),
                );
            }
        } catch (_error) {
            if (!cancelledRef.current) showToast(t('errors.generate_cards'), 'error');
        } finally {
            setIsGen(false);
            setProgress(null);
        }
    };

    // "Generate N more": the batch size of what this run makes (questions only: the question count).
    const moreCount = selectedFormats.size > 0 ? cardCount : questionCount;

    const generateMoreButton = (
        <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleGenerate(true)}
            disabled={!canGenerate}
            isLoading={isGenerating}
            icon={!isGenerating && <Plus size={14} />}
            title={t('ai.generate_more_tip', { count: moreCount })}
            data-testid="generate-more"
        >
            {t('ai.generate_more', { count: moreCount })}
        </Button>
    );

    // One-shot autostart loading view: shown only on the FIRST generation
    // pass kicked off by autoStart, before any drafts exist. It's the same
    // screen DocumentsPage shows while analyzing, so the two read as one.
    // "Generate more" keeps the review in view while the new batch is made.
    if (autoStart && isGenerating && !hasGenerated) {
        const handleCancel = onCancel && (() => {
            cancelledRef.current = true;
            onCancel();
        });
        return (
            <GenerationScreen
                status={t(stageLabelKey(progress))}
                note={loadingNote}
                onCancel={handleCancel}
            />
        );
    }

    return (
        <div className="ai-generator">
            {/* Generation settings — collapsible. Header is always visible so
                users can expand to tweak formats / difficulty / count and
                generate more. Collapsed-by-default after autoStart so the
                review is the primary visual on the one-shot landing. */}
            <div className={`ai-settings-section${settingsExpanded ? ' is-expanded' : ' is-collapsed'}`}>
                <button
                    type="button"
                    className="ai-settings-toggle"
                    onClick={() => setSettingsExpanded((v) => !v)}
                    aria-expanded={settingsExpanded}
                    aria-controls="ai-settings-panel"
                >
                    <span className="ai-settings-toggle__label">
                        {settingsExpanded ? t('ai.hide_settings') : t('ai.show_settings')}
                    </span>
                    {settingsExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>

                {settingsExpanded && (
                    <div id="ai-settings-panel" className="ai-settings-panel">
                        <div className="ai-generator-settings">
                            <Select
                                label={t('ai.target_deck')}
                                value={selectedDeckId}
                                onChange={(e) => {
                                    if (e.target.value === 'new') {
                                        setShowDeckEditor(true);
                                    } else {
                                        setSelectedDeckId(e.target.value);
                                    }
                                }}
                                options={deckOptions}
                                placeholder={t('ai.select_deck')}
                            />

                            <div>
                                <Input
                                    type="number"
                                    label={t('ai.cards_per_batch')}
                                    min={1}
                                    max={MAX_GENERATION_COUNT}
                                    value={cardCount}
                                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                        setCardCount(Math.max(1, Math.min(MAX_GENERATION_COUNT, Number(e.target.value) || 1)))}
                                />
                                <p className="ai-count-hint">{t('ai.count_default_hint', { count: DEFAULT_GENERATION_COUNT })}</p>
                            </div>

                            <Button
                                variant="primary"
                                onClick={() => void handleGenerate(hasGenerated)}
                                disabled={!canGenerate}
                                isLoading={isGenerating}
                                icon={!isGenerating && <Sparkles size={16} />}
                                style={{ marginTop: 'auto' }}
                            >
                                {hasGenerated ? t('ai.generate_more', { count: moreCount }) : t('ai.generate_button')}
                            </Button>

                            {includeQuestions && (
                                <Input
                                    type="number"
                                    label={t('questions.per_batch')}
                                    min={1}
                                    max={MAX_QUESTION_COUNT}
                                    value={questionCount}
                                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                        setQuestionCount(Math.max(1, Math.min(MAX_QUESTION_COUNT, Number(e.target.value) || 1)))}
                                    data-testid="question-count"
                                />
                            )}

                            {isGenerating && (
                                <InlineGenerationProgress progress={progress} />
                            )}
                        </div>

                        {/* Generation Options */}
                        <div className="ai-generation-options">
                            <div className="ai-format-picker">
                                <label className="ai-format-picker__label">{t('ai.card_format')}</label>
                                <div className="ai-format-picker__pills" role="group" aria-label={t('ai.card_format')}>
                                    {([
                                        { value: 'basic',            label: t('ai.format_basic') },
                                        { value: 'cloze',            label: t('ai.format_cloze') },
                                        { value: 'reversed',         label: t('ai.format_reversed') },
                                        { value: 'true-false',       label: t('ai.format_true_false') },
                                        { value: 'compare-contrast', label: t('ai.format_compare_contrast') },
                                        { value: 'multiple-choice',  label: t('ai.format_multiple_choice') },
                                    ] as const).map((opt) => {
                                        const active = selectedFormats.has(opt.value);
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                className={`ai-format-pill${active ? ' ai-format-pill--active' : ''}`}
                                                onClick={() => toggleFormat(opt.value)}
                                                aria-pressed={active}
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                    <button
                                        type="button"
                                        className={`ai-format-pill ai-format-pill--questions${includeQuestions ? ' ai-format-pill--active' : ''}`}
                                        onClick={() => setIncludeQuestions((v) => !v)}
                                        aria-pressed={includeQuestions}
                                        title={t('questions.format_tip')}
                                        data-testid="format-questions"
                                    >
                                        {t('questions.format_pill')}
                                    </button>
                                </div>
                            </div>

                            <Select
                                label={t('ai.difficulty')}
                                value={difficulty}
                                onChange={(e) => setDifficulty(e.target.value as AIGenerationOptions['difficulty'])}
                                options={[
                                    { label: t('ai.difficulty_essential'), value: 'essential' },
                                    { label: t('ai.difficulty_detailed'), value: 'detailed' },
                                ]}
                            />

                            <Input
                                label={t('ai.custom_instructions')}
                                multiline
                                value={customInstructions}
                                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setCustomInstructions(e.target.value)}
                                placeholder={t('ai.custom_instructions_placeholder')}
                                rows={2}
                            />
                        </div>
                    </div>
                )}
            </div>

            {/* This run's drafts, reviewed in place (SEKEL-165). */}
            {hasGenerated && runDrafts.length > 0 && (
                <div className="ai-cards-preview">
                    <div className="ai-cards-header">
                        <div>
                            <h3>{t('ai.review_drafts_title', { count: runDrafts.length })}</h3>
                            <p className="ai-generation-stats">
                                {t('ai.review_drafts_hint')}
                                {generationStats && generationStats.filtered > 0 && (
                                    <> {t('ai.generation_stats', { generated: generationStats.generated, filtered: generationStats.filtered })}</>
                                )}
                            </p>
                        </div>
                    </div>
                    <DraftReviewContainer
                        key={selectedDeckId}
                        userId={userId}
                        drafts={runDrafts}
                        initialDeckId={selectedDeckId || undefined}
                        toolbarExtra={generateMoreButton}
                        onAccepted={(n) => setAcceptedCount((c) => c + n)}
                    />
                </div>
            )}

            {/* This run's question drafts (SEKEL-172), reviewed in place too. */}
            {hasGenerated && runQuestions.length > 0 && (
                <div className="ai-cards-preview" data-testid="run-question-drafts">
                    <div className="ai-cards-header">
                        <div>
                            <h3>{t('questions.review_run_title', { count: runQuestions.length })}</h3>
                            <p className="ai-generation-stats">{t('questions.review_run_hint')}</p>
                        </div>
                    </div>
                    <QuestionDraftReviewContainer
                        key={`q-${selectedDeckId}`}
                        userId={userId}
                        drafts={runQuestions}
                        initialDeckId={selectedDeckId || undefined}
                        toolbarExtra={runDrafts.length === 0 ? generateMoreButton : undefined}
                    />
                </div>
            )}

            {/* Empty state once this run's drafts are all handled */}
            {hasGenerated && runDrafts.length === 0 && runQuestions.length === 0 && !isGenerating && !draftsFetching && (
                <div className="ai-empty-state">
                    <CheckCircle size={40} className="empty-state__icon" />
                    <h3>{t('ai.all_processed')}</h3>
                    <p className="text-muted">
                        {acceptedCount > 0 ? t('ai.added_success', { count: acceptedCount }) : t('ai.all_processed_desc')}
                    </p>
                    <div className="ai-empty-state__actions">
                        {generateMoreButton}
                        <Button
                            variant="secondary"
                            onClick={onComplete}
                            icon={<Inbox size={16} />}
                        >
                            {t('ai.start_new')}
                        </Button>
                    </div>
                </div>
            )}

            {showDeckEditor && (
                <DeckEditor
                    userId={userId}
                    onClose={() => setShowDeckEditor(false)}
                    onSuccess={(newDeck) => {
                        setSelectedDeckId(newDeck.id);
                        setShowDeckEditor(false);
                    }}
                />
            )}
        </div>
    );
}
