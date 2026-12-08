import { forwardRef, useId, type SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

type Props = SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string | undefined; hideLabel?: boolean };

export const SelectField = forwardRef<HTMLSelectElement, Props>(function SelectField(
  { label, error, hideLabel, className, id, children, ...rest },
  ref,
) {
  const autoId = useId();
  const selectId = id ?? autoId;
  return (
    <div className="grid gap-s1">
      <label htmlFor={selectId} className={hideLabel ? 'sr-only' : 'font-bold'}>
        {label}
      </label>
      <select
        ref={ref}
        id={selectId}
        aria-invalid={error ? true : undefined}
        className={cn('w-full min-h-touch rounded-md border border-control-border bg-panel text-text px-s3', className)}
        {...rest}
      >
        {children}
      </select>
      {error && (
        <p className="text-sm text-danger" role="alert">
          ⚠ {error}
        </p>
      )}
    </div>
  );
});
