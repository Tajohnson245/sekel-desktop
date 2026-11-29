import { useMemo } from 'react';
import { FileText, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { highlightSegments, parseSourceRef } from '../../lib/sourceLink';
import './SourcePanel.css';

export interface SourcePanelProps {
    docName: string | null | undefined;
    sourceRef?: string | null;
    excerpt: string | null | undefined;
    /** Answer key terms to highlight in the excerpt. */
    terms: string[];
    onClose?: () => void;
    /** Rendered as a floating popover (study, leech prompt) or inline (drafts). */
    variant?: 'popover' | 'inline';
}

/**
 * Where a card came from (SEKEL-165): document name, page / slide when known,
 * and the excerpt it was generated from with the answer's key terms marked —
 * so a learner can check a card against its source instead of trusting it.
 */
export default function SourcePanel({ docName, sourceRef, excerpt, terms, onClose, variant = 'popover' }: SourcePanelProps) {
    const { t } = useTranslation();
    const ref = useMemo(() => parseSourceRef(sourceRef), [sourceRef]);
    const segments = useMemo(() => highlightSegments(excerpt ?? '', terms), [excerpt, terms]);
    const location = ref?.page != null
        ? t('source.page', { page: ref.page })
        : ref?.slide != null
            ? t('source.slide', { slide: ref.slide })
            : null;

    return (
        <div
            className={`source-panel source-panel--${variant}`}
            role={variant === 'popover' ? 'dialog' : 'region'}
            aria-label={t('source.title')}
            data-testid="source-panel"
        >
            <div className="source-panel__head">
                <FileText size={14} aria-hidden="true" />
                <span className="source-panel__doc" title={docName ?? undefined}>{docName || t('source.unknown_doc')}</span>
                {location && <span className="source-panel__loc">· {location}</span>}
                {onClose && (
                    <button type="button" className="source-panel__close" onClick={onClose} aria-label={t('source.close')}>
                        <X size={14} />
                    </button>
                )}
            </div>
            {excerpt ? (
                <blockquote className="source-panel__excerpt" data-testid="source-excerpt">
                    {segments.map((s, i) => (s.hit ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
                </blockquote>
            ) : (
                <p className="source-panel__missing" data-testid="source-missing">{t('source.not_found')}</p>
            )}
        </div>
    );
}
