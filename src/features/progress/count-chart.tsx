import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { colorClass } from '@/features/categories/category-badge';
import { cn } from '@/lib/cn';
import type { Count } from '@shared/progress';

type Row = Count & { color?: string | null };
type Props = { id: string; title: string; first: string; rows: Row[] };

/** Completed out of planned, one bar for each row, with the numbers beside it. The same data is also a table. */
export function CountChart({ id, title, first, rows }: Props) {
  const [table, setTable] = useState(false);
  const max = Math.max(...rows.map((r) => r.total), 1);
  const width = (n: number) => ({ width: `${(n / max) * 100}%` });
  return (
    <section aria-labelledby={id} className="bg-panel border border-divider rounded-lg p-s4 grid gap-s3">
      <div className="flex flex-wrap items-center justify-between gap-s2">
        <h2 id={id} className="text-card font-bold">
          {title}
        </h2>
        <Button aria-pressed={table} aria-label={`תצוגת טבלה: ${title}`} onClick={() => setTable(!table)}>
          {table ? 'חזרה לגרף' : 'תצוגת טבלה'}
        </Button>
      </div>
      {table ? (
        <table className="w-full border-collapse text-start">
          <thead>
            <tr className="border-b border-divider text-sm text-secondary">
              {[first, 'תוכננו', 'הושלמו'].map((h) => (
                <th key={h} scope="col" className="text-start font-normal py-s2">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-divider last:border-b-0">
                <th scope="row" className="text-start font-normal py-s2 break-words">
                  {r.label}
                </th>
                <td className="tabular-nums">{r.total}</td>
                <td className="tabular-nums">{r.done}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <p className="m-0 flex flex-wrap gap-s4 text-sm text-secondary" aria-hidden="true">
            <span className="flex items-center gap-s1">
              <span className="size-3 rounded-sm bg-focus" /> הושלמו
            </span>
            <span className="flex items-center gap-s1">
              <span className="size-3 rounded-sm bar-rest" /> עוד לא
            </span>
          </p>
          <ul className="list-none m-0 p-0 grid gap-s3">
            {rows.map((r) => (
              <li key={r.key} className="grid gap-s1">
                <div className="flex justify-between gap-s3">
                  <span className="min-w-0 break-words flex items-center gap-s2">
                    {r.color !== undefined && <span aria-hidden="true" className={cn('size-3 shrink-0 rounded-full', colorClass(r.color ?? ''))} />}
                    <span className="min-w-0 break-words">{r.label}</span>
                  </span>
                  <span className="shrink-0 text-secondary">{r.total ? `${r.done} מתוך ${r.total}` : 'אין משימות'}</span>
                </div>
                {r.total > 0 && (
                  <div className="flex gap-[2px] h-3" aria-hidden="true">
                    {r.done > 0 && <span className={cn('bg-focus', r.done === r.total && 'rounded-e-sm')} style={width(r.done)} />}
                    {r.total > r.done && <span className="bar-rest rounded-e-sm" style={width(r.total - r.done)} />}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
