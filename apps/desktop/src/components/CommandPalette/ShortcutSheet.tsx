import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { SHORTCUTS, SHORTCUT_GROUPS, formatKeys } from '../../lib/shortcuts';
import './CommandPalette.css';

interface ShortcutSheetProps {
    onClose: () => void;
    mac?: boolean;
}

/**
 * Keyboard cheat sheet (SEKEL-164), opened with `?`. Generated from the
 * shortcut registry (lib/shortcuts.ts), grouped and localized.
 */
export default function ShortcutSheet({ onClose, mac }: ShortcutSheetProps) {
    const { t } = useTranslation();
    const closeRef = useRef<HTMLButtonElement>(null);

    useEffect(() => { closeRef.current?.focus(); }, []);

    return (
        <div className="cmdk-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div
                className="shortcut-sheet"
                role="dialog"
                aria-modal="true"
                aria-labelledby="shortcut-sheet-title"
                data-testid="shortcut-sheet"
                onKeyDown={(e) => {
                    // Keys pressed over the sheet never reach a screen's key map (study keys).
                    e.stopPropagation();
                    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
                    else if (e.key === 'Tab') e.preventDefault();
                }}
            >
                <div className="shortcut-sheet__header">
                    <h2 id="shortcut-sheet-title" className="shortcut-sheet__title">{t('shortcuts.title')}</h2>
                    <button
                        ref={closeRef}
                        className="shortcut-sheet__close"
                        onClick={onClose}
                        aria-label={t('common.close', { defaultValue: 'Close' })}
                        data-testid="shortcut-sheet-close"
                    >
                        <X size={16} />
                    </button>
                </div>
                <div className="shortcut-sheet__body">
                    {SHORTCUT_GROUPS.map((group) => (
                        <section key={group} className="shortcut-sheet__group" aria-labelledby={`shortcut-group-${group}`}>
                            <h3 id={`shortcut-group-${group}`}>{t(`shortcuts.group_${group}`)}</h3>
                            <dl className="shortcut-sheet__list">
                                {SHORTCUTS.filter((s) => s.group === group).map((s) => (
                                    <div key={s.id} className="shortcut-sheet__row">
                                        <dt>{t(`shortcuts.${s.labelKey}`)}</dt>
                                        <dd>
                                            {formatKeys(s.keys, mac).map((k) => <kbd key={k} className="kbd">{k}</kbd>)}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </section>
                    ))}
                </div>
                <div className="shortcut-sheet__footer">
                    {t('shortcuts.footer', { keys: formatKeys(['Mod', 'K'], mac).join(' ') })}
                </div>
            </div>
        </div>
    );
}
