import type { Category } from '@/lib/database.types';
import { cn } from '@/lib/cn';

const BG: Record<string, string> = {
  pistachio: 'bg-pistachio',
  lavender: 'bg-lavender',
  butter: 'bg-butter',
  pink: 'bg-pink',
  blue: 'bg-blue',
};

export function colorClass(color: string): string {
  return BG[color] ?? 'bg-lavender';
}

/** The name is always shown, so colour is never the only signal. */
export function CategoryBadge({ category }: { category: Pick<Category, 'name' | 'color'> }) {
  return (
    <span className={cn('inline-flex items-center gap-s1 rounded-full px-s2 py-[2px] text-xs text-ink', colorClass(category.color))}>
      {category.name}
    </span>
  );
}
