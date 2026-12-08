import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './button';

/** Error notice: colour is never the only signal (icon + text). */
export function ErrorNotice({ children, onRetry, className }: { children: ReactNode; onRetry?: () => void; className?: string }) {
  return (
    <div
      role="alert"
      className={cn('rounded-sm bg-pink text-ink p-s3 border-s-4 border-danger grid gap-s2', className)}
    >
      <p className="m-0 flex gap-s2">
        <span aria-hidden="true">⚠</span>
        <span>{children}</span>
      </p>
      {onRetry && (
        <div>
          <Button variant="outline" onClick={onRetry}>
            ניסיון חוזר
          </Button>
        </div>
      )}
    </div>
  );
}

export function SuccessNotice({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="status" className={cn('rounded-sm bg-pistachio text-ink p-s3 border-s-4 border-success', className)}>
      <p className="m-0 flex gap-s2">
        <span aria-hidden="true">✓</span>
        <span>{children}</span>
      </p>
    </div>
  );
}

export function InfoNotice({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-sm bg-blue text-ink p-s3', className)}>
      <p className="m-0 flex gap-s2">
        <span aria-hidden="true">ℹ</span>
        <span>{children}</span>
      </p>
    </div>
  );
}

export function Loading({ label = 'טוען…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-s2 p-s6 text-secondary">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
