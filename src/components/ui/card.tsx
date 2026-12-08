import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'panel' | 'pistachio' | 'lavender' | 'butter' | 'pink' | 'blue';
const tones: Record<Tone, string> = {
  panel: 'bg-panel border border-divider',
  pistachio: 'bg-pistachio',
  lavender: 'bg-lavender',
  butter: 'bg-butter',
  pink: 'bg-pink',
  blue: 'bg-blue',
};

export function Card({ tone = 'panel', className, ...rest }: HTMLAttributes<HTMLDivElement> & { tone?: Tone }) {
  return <div className={cn('rounded-lg p-s4 text-ink', tones[tone], className)} {...rest} />;
}
