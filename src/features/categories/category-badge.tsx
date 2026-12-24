import type { Category } from '@/lib/types';
import { cn } from '@/lib/cn';

const BG: Record<string, string> = {
  work: 'bg-cat-work',
  home: 'bg-cat-home',
  study: 'bg-cat-study',
  couple: 'bg-cat-couple',
  family: 'bg-cat-family',
  health: 'bg-cat-health',
  money: 'bg-cat-money',
  errands: 'bg-cat-errands',
  leisure: 'bg-cat-leisure',
  self: 'bg-cat-self',
  growth: 'bg-cat-growth',
  general: 'bg-cat-general',
};

export function colorClass(color: string): string {
  return BG[color] ?? 'bg-cat-general';
}

/** The name is always shown, so colour is never the only signal. */
export function CategoryBadge({ category }: { category: Pick<Category, 'name' | 'color'> }) {
  return (
    <span className={cn('inline-flex items-center gap-s1 rounded-full px-s2 py-[2px] text-xs text-ink', colorClass(category.color))}>
      {category.name}
    </span>
  );
}
