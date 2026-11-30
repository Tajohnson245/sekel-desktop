import { useEffect, useRef } from 'react';
import { MoreHorizontal, Pencil, PauseCircle, Moon, Flag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FLAG_COLORS, flagKey, nextFlag } from '../../lib/cardTriage';

export type CardAction = 'edit' | 'suspend' | 'bury' | 'flag';

interface CardActionsMenuProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onAction: (action: CardAction) => void;
    /** The current card's flag (0 = none) — the Flag item previews the next one. */
    flag: number;
    disabled?: boolean;
}

/**
 * The "⋯" menu on the study card (SEKEL-162): the same Edit / Suspend / Bury /
 * Flag actions as the E / S / B / F keys, with the shortcut shown for each, so
 * mouse users get them too and keyboard users can learn them.
 */
export default function CardActionsMenu({ open, onOpenChange, onAction, flag, disabled }: CardActionsMenuProps) {
    const { t } = useTranslation();
    const rootRef = useRef<HTMLDivElement>(null);

    // Close on an outside click.
    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) onOpenChange(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open, onOpenChange]);

    const next = flagKey(nextFlag(flag));
    const flagLabel = next
        ? t('study.triage.flag_as', { defaultValue: 'Flag {{color}}', color: t(`study.triage.flags.${next}`) })
        : t('study.triage.flag_clear', { defaultValue: 'Clear flag' });

    const items: { action: CardAction; label: string; kbd: string; icon: React.ReactNode }[] = [
        { action: 'edit', label: t('study.triage.edit', { defaultValue: 'Edit card' }), kbd: 'E', icon: <Pencil size={15} /> },
        { action: 'suspend', label: t('study.triage.suspend', { defaultValue: 'Suspend' }), kbd: 'S', icon: <PauseCircle size={15} /> },
        { action: 'bury', label: t('study.triage.bury', { defaultValue: 'Bury until tomorrow' }), kbd: 'B', icon: <Moon size={15} /> },
        {
            action: 'flag',
            label: flagLabel,
            kbd: 'F',
            icon: <Flag size={15} style={next ? { color: FLAG_COLORS[next] } : undefined} />,
        },
    ];

    return (
        <div className="card-actions" ref={rootRef}>
            <button
                type="button"
                className="card-actions__trigger"
                aria-label={t('study.triage.menu_label', { defaultValue: 'Card actions' })}
                title={t('study.triage.menu_label', { defaultValue: 'Card actions' })}
                aria-haspopup="menu"
                aria-expanded={open}
                disabled={disabled}
                onClick={() => onOpenChange(!open)}
                data-testid="card-actions-trigger"
            >
                <MoreHorizontal size={18} />
            </button>
            {open && (
                <div className="card-actions__menu" role="menu" data-testid="card-actions-menu">
                    {items.map((item) => (
                        <button
                            key={item.action}
                            type="button"
                            role="menuitem"
                            className="card-actions__item"
                            onClick={() => { onOpenChange(false); onAction(item.action); }}
                            data-testid={`card-action-${item.action}`}
                        >
                            <span className="card-actions__icon">{item.icon}</span>
                            <span className="card-actions__label">{item.label}</span>
                            <span className="kbd">{item.kbd}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
