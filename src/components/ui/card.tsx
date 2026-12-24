import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'panel' | 'pistachio' | 'lavender' | 'butter' | 'pink' | 'blue';
const tones: Record<Tone, string> = {
  panel: 'bg-panel border border-divider',
  pistachio: 'pastel bg-pistachio',
  lavender: 'pastel bg-lavender',
  butter: 'pastel bg-butter',
  pink: 'pastel bg-pink',
  blue: 'pastel bg-blue',
};

export function Card({ tone = 'panel', className, ...rest }: HTMLAttributes<HTMLDivElement> & { tone?: Tone }) {
  return <div className={cn('rounded-lg p-s4', tones[tone], className)} {...rest} />;
}
