import { forwardRef, useId, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: ReactNode; error?: string | undefined };

export const TextArea = forwardRef<HTMLTextAreaElement, Props>(function TextArea({ label, hint, error, className, id, ...rest }, ref) {
  const autoId = useId();
  const areaId = id ?? autoId;
  const describedBy = [error && `${areaId}-error`, hint && `${areaId}-hint`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="grid gap-s1 min-w-0">
      <label htmlFor={areaId} className="font-bold">
        {label}
      </label>
      <textarea
        ref={ref}
        id={areaId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn('w-full min-w-0 rounded-md border bg-panel text-text px-s3 py-s2 resize-y', error ? 'border-danger' : 'border-control-border', className)}
        {...rest}
      />
      {hint && (
        <small id={`${areaId}-hint`} className="text-sm text-secondary">
          {hint}
        </small>
      )}
      {error && (
        <p id={`${areaId}-error`} className="m-0 text-sm text-danger" role="alert">
          ⚠ {error}
        </p>
      )}
    </div>
  );
});
