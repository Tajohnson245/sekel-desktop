import { createContext, useContext, useState, useCallback, type ReactNode } from 'react';
import { CheckCircle, AlertCircle, X } from 'lucide-react';
import './Toast.css';

type ToastVariant = 'success' | 'error';

export interface ToastOptions {
    /** A button on the toast (e.g. Undo); clicking it runs onClick and dismisses the toast. */
    action?: { label: string; onClick: () => void };
    /** Auto-dismiss delay; defaults to ~2.2s, or 6s when the toast has an action. */
    durationMs?: number;
}

interface Toast {
    id: number;
    message: string;
    variant: ToastVariant;
    action?: ToastOptions['action'];
}

interface ToastContextValue {
    showToast: (message: string, variant?: ToastVariant, options?: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let nextId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
    const [toasts, setToasts] = useState<Toast[]>([]);

    const showToast = useCallback((message: string, variant: ToastVariant = 'success', options?: ToastOptions) => {
        const id = nextId++;
        setToasts(prev => [...prev, { id, message, variant, action: options?.action }]);
        // Auto-dismiss ~2.2s (spec §6); an actionable toast stays long enough to use.
        setTimeout(() => {
            setToasts(prev => prev.filter(t => t.id !== id));
        }, options?.durationMs ?? (options?.action ? 6000 : 2200));
    }, []);

    const dismiss = useCallback((id: number) => {
        setToasts(prev => prev.filter(t => t.id !== id));
    }, []);

    return (
        <ToastContext.Provider value={{ showToast }}>
            {children}
            <div className="toast-container" role="status" aria-live="polite">
                {toasts.map(toast => (
                    <div key={toast.id} className={`toast toast--${toast.variant}`}>
                        {toast.variant === 'success' ? (
                            <CheckCircle size={16} />
                        ) : (
                            <AlertCircle size={16} />
                        )}
                        <span className="toast__message">{toast.message}</span>
                        {toast.action && (
                            <button
                                className="toast__action"
                                onClick={() => { toast.action!.onClick(); dismiss(toast.id); }}
                                data-testid="toast-action"
                            >
                                {toast.action.label}
                            </button>
                        )}
                        <button className="toast__close" onClick={() => dismiss(toast.id)} aria-label="Dismiss">
                            <X size={14} />
                        </button>
                    </div>
                ))}
            </div>
        </ToastContext.Provider>
    );
}

export function useToast(): ToastContextValue {
    const ctx = useContext(ToastContext);
    if (!ctx) throw new Error('useToast must be used within ToastProvider');
    return ctx;
}
