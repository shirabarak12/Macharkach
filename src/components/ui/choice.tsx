import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Option<T extends string> = { id: T; label: string; example?: string };
type Props<T extends string> = {
  legend: ReactNode;
  name: string;
  options: readonly Option<T>[];
  value: T | null;
  onChange: (value: T) => void;
};

/** One choice out of a few, as large rows. The dot and the bold text mark the choice, not only the colour. */
export function ChoiceList<T extends string>({ legend, name, options, value, onChange }: Props<T>) {
  return (
    <fieldset className="grid gap-s2 border-0 p-0 m-0 min-w-0">
      <legend className="font-bold mb-s2">{legend}</legend>
      {options.map((o) => {
        const checked = value === o.id;
        return (
          <label
            key={o.id}
            className={cn(
              'flex items-center gap-s3 min-h-touch px-s4 py-s2 rounded-md border cursor-pointer',
              checked ? 'bg-lavender text-ink border-text font-bold' : 'bg-panel border-control-border',
              'has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline-offset-2',
            )}
          >
            <input type="radio" name={name} className="sr-only" checked={checked} onChange={() => onChange(o.id)} />
            <span aria-hidden="true">{checked ? '●' : '○'}</span>
            <span className="grid">
              <span>{o.label}</span>
              {o.example && <span className={cn('text-sm font-normal', !checked && 'text-secondary')}>{o.example}</span>}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
