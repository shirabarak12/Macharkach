import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

type Variant = 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';

const variants: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary border-primary',
  secondary: 'bg-lavender text-ink border-focus',
  outline: 'bg-panel text-text border-control-border',
  danger: 'bg-panel text-danger border-control-border',
  ghost: 'bg-transparent text-text border-transparent',
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  loading?: boolean;
  full?: boolean;
};

export const buttonClasses = (variant: Variant = 'outline', full = false) =>
  cn(
    'inline-flex items-center justify-center gap-s2 min-h-touch px-s4 py-s2 rounded-md border font-bold',
    'cursor-pointer no-underline transition-[filter] duration-150 hover:brightness-95',
    'disabled:opacity-55 disabled:cursor-not-allowed disabled:hover:brightness-100',
    variants[variant],
    full && 'w-full',
  );

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'outline', loading = false, full = false, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonClasses(variant, full), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
});
