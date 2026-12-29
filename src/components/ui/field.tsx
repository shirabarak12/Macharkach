import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
  required?: boolean;
};

export const TextField = forwardRef<HTMLInputElement, FieldProps>(function TextField(
  { label, error, hint, required, className, id, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="grid gap-s1 min-w-0">
      <label htmlFor={inputId} className="font-bold">
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        aria-required={required || undefined}
        className={cn(
          'w-full min-w-0 min-h-touch rounded-md border bg-panel text-text px-s3 py-s2',
          error ? 'border-danger' : 'border-control-border',
          className,
        )}
        {...rest}
      />
      {hint && (
        <small id={hintId} className="text-sm text-secondary">
          {hint}
        </small>
      )}
      {error && (
        <p id={errorId} className="text-sm text-danger flex items-center gap-s1" role="alert">
          <span aria-hidden="true">⚠</span>
          {error}
        </p>
      )}
    </div>
  );
});

type CheckboxProps = InputHTMLAttributes<HTMLInputElement> & {
  label: ReactNode;
  error?: string | undefined;
};

export const CheckboxField = forwardRef<HTMLInputElement, CheckboxProps>(function CheckboxField(
  { label, error, id, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errorId = `${inputId}-error`;
  return (
    <div className="grid gap-s1">
      <div className="flex items-start gap-s2 min-h-touch py-s2">
        <input
          ref={ref}
          id={inputId}
          type="checkbox"
          className="mt-[2px]"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          {...rest}
        />
        <label htmlFor={inputId} className="text-sm leading-normal pb-[3px]">
          {label}
        </label>
      </div>
      {error && (
        <p id={errorId} className="text-sm text-danger flex items-center gap-s1" role="alert">
          <span aria-hidden="true">⚠</span>
          {error}
        </p>
      )}
    </div>
  );
});
