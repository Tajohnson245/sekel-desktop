import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Cloud, CloudCheck, CloudOff, RefreshCw } from 'lucide-react';
import { useSettledValue, useSyncIndicator } from '../../hooks/useSyncIndicator';
import { ANNOUNCE_SETTLE_MS, syncedAgo, type SyncIndicatorKind, type SyncIndicatorView } from '../../lib/syncIndicator';
import './SyncIndicator.css';

type T = (key: string, opts?: Record<string, unknown>) => string;

/** The one-line label for a state (tooltip, aria-label, popover heading). */
export function syncIndicatorLabel(t: T, view: SyncIndicatorView & { now: number }): string {
    switch (view.kind) {
        case 'syncing': return t('sync_indicator.syncing');
        case 'offline': return t('sync_indicator.offline');
        case 'attention':
            if (view.failed === 0) return t('sync_indicator.problem');
            return view.serverOutdated
                ? t('sync_indicator.attention_server', { count: view.failed })
                : t('sync_indicator.attention', { count: view.failed });
        case 'synced': {
            const ago = syncedAgo(view.lastSyncAt, view.now);
            if (!view.lastSyncAt) return t('sync_indicator.synced');
            if (!ago) return t('sync_indicator.synced_just_now');
            return t(`sync_indicator.synced_${ago.unit}s_ago`, { count: ago.value });
        }
        default: return '';
    }
}

/** What a screen reader hears when the state settles; syncing itself isn't announced. */
function announcement(t: T, kind: SyncIndicatorKind, failed: number): string {
    switch (kind) {
        case 'synced': return t('sync_indicator.announce_synced');
        case 'offline': return t('sync_indicator.offline');
        case 'attention': return failed > 0 ? t('sync_indicator.attention', { count: failed }) : t('sync_indicator.problem');
        default: return '';
    }
}

function StateIcon({ kind }: { kind: SyncIndicatorKind }) {
    if (kind === 'offline') return <CloudOff size={15} aria-hidden />;
    if (kind === 'syncing') return <Cloud size={15} aria-hidden />;
    if (kind === 'attention') return <Cloud size={15} aria-hidden />;
    return <CloudCheck size={15} aria-hidden />;
}

interface SyncIndicatorProps {
    /** footer: an icon in the sidebar identity row; dot: the collapsed-sidebar dot. */
    variant?: 'footer' | 'dot';
}

/**
 * SEKEL-169: a quiet, honest sync status. Nothing while it's routine work
 * under a second; neutral (never red) offline; amber only when the server
 * keeps refusing changes, with a way to retry. Never a modal.
 */
export function SyncIndicator({ variant = 'footer' }: SyncIndicatorProps) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const view = useSyncIndicator();
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const popoverId = useId();

    const settled = useSettledValue(announcement(t, view.kind, view.failed), ANNOUNCE_SETTLE_MS);

    // Close on outside click / Escape (focus back on the button).
    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
                buttonRef.current?.focus();
            }
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey, true);
        };
    }, [open]);

    if (view.kind === 'hidden') return null;

    const label = syncIndicatorLabel(t, view);
    const canRetry = view.failed > 0;

    const runSync = async () => {
        setBusy(true);
        try {
            const sync = window.electronAPI.sync;
            await (canRetry ? sync.retryFailed() : sync.syncNow());
        } catch {
            // The status event carries the outcome; nothing to add here.
        } finally {
            setBusy(false);
        }
    };

    const detail = (() => {
        if (view.kind === 'offline') return t('sync_indicator.offline_detail');
        if (view.kind === 'attention') {
            if (view.failed === 0) return t('sync_indicator.problem_detail');
            return view.serverOutdated ? t('sync_indicator.attention_server_detail') : t('sync_indicator.attention_detail');
        }
        return null;
    })();

    return (
        <div ref={rootRef} className={`sync-indicator sync-indicator--${variant} is-${view.kind}`} data-testid="sync-indicator" data-state={view.kind}>
            <button
                ref={buttonRef}
                type="button"
                className="sync-indicator__btn"
                aria-label={label}
                aria-expanded={open}
                aria-controls={open ? popoverId : undefined}
                aria-haspopup="dialog"
                onClick={() => setOpen((o) => !o)}
                data-testid="sync-indicator-btn"
            >
                {variant === 'footer' ? <StateIcon kind={view.kind} /> : null}
                <span className="sync-indicator__dot" aria-hidden />
            </button>
            {!open && (
                <span className="sync-indicator__tip" aria-hidden data-testid="sync-indicator-tip">
                    {label}
                </span>
            )}
            <span className="sync-indicator__sr" role="status" aria-live="polite" data-testid="sync-indicator-live">
                {settled}
            </span>

            {open && (
                <div id={popoverId} role="dialog" aria-label={t('sync.title')} className="sync-indicator__popover" data-testid="sync-popover">
                    <div className="sync-indicator__popover-title">{label}</div>
                    {detail && <p className="sync-indicator__popover-text">{detail}</p>}
                    {view.pending > 0 && view.kind !== 'syncing' && (
                        <p className="sync-indicator__popover-text">{t('sync.pending', { count: view.pending })}</p>
                    )}
                    {view.kind === 'attention' && view.failed > 0 && (
                        <p className="sync-indicator__popover-text">{t('sync_indicator.safe_locally')}</p>
                    )}
                    <div className="sync-indicator__popover-actions">
                        <button
                            type="button"
                            className="sync-indicator__action sync-indicator__action--primary"
                            onClick={runSync}
                            disabled={busy || view.kind === 'syncing'}
                            data-testid={canRetry ? 'sync-retry-btn' : 'sync-now-btn'}
                        >
                            <RefreshCw size={13} aria-hidden className={busy ? 'is-spinning' : undefined} />
                            {canRetry ? t('sync_indicator.retry') : t('sync.sync_now')}
                        </button>
                        <button
                            type="button"
                            className="sync-indicator__action"
                            onClick={() => { setOpen(false); navigate('/profile#backup'); }}
                            data-testid="sync-settings-link"
                        >
                            {t('sync_indicator.open_settings')}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
