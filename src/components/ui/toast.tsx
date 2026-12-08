import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from './button';

type Toast = { id: number; text: string; actionLabel?: string; onAction?: () => void };
type ToastApi = { show: (t: Omit<Toast, 'id'>) => void };

const ToastContext = createContext<ToastApi | null>(null);
const DURATION_MS = 8000;

/** One message at a time, announced politely, with an optional action such as Undo. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const seq = useRef(0);

  const dismiss = useCallback(() => {
    window.clearTimeout(timer.current);
    setToast(null);
  }, []);

  const show = useCallback((t: Omit<Toast, 'id'>) => {
    window.clearTimeout(timer.current);
    seq.current += 1;
    setToast({ ...t, id: seq.current });
    timer.current = window.setTimeout(() => setToast(null), DURATION_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  const api = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" role="status" className="fixed bottom-[96px] md:bottom-s6 inset-x-s4 md:inset-x-auto md:start-s6 z-50 pointer-events-none">
        {toast && (
          <div
            key={toast.id}
            className="pointer-events-auto bg-ink text-surface rounded-lg px-s4 py-s3 flex items-center gap-s3 max-w-[420px] shadow-[var(--shadow-dialog)]"
          >
            <span className="flex-1">{toast.text}</span>
            {toast.actionLabel && toast.onAction && (
              <Button
                variant="secondary"
                onClick={() => {
                  toast.onAction?.();
                  dismiss();
                }}
              >
                {toast.actionLabel}
              </Button>
            )}
            <button
              type="button"
              onClick={dismiss}
              aria-label="סגירת ההודעה"
              className="min-h-touch min-w-touch bg-transparent border-0 text-surface cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
