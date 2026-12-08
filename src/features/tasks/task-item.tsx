import { Link } from 'react-router-dom';
import { Hourglass, ListTree, Repeat, Trash2 } from 'lucide-react';
import type { Category, Task, TaskMetaRow } from '@/lib/database.types';
import { cn } from '@/lib/cn';
import { CategoryBadge } from '@/features/categories/category-badge';
import { isOverdue, taskDateLabel } from '@shared/tasks';

type Props = {
  task: Task;
  category: Category | undefined;
  tz: string;
  today: string;
  now: Date;
  busy?: boolean;
  meta?: TaskMetaRow | undefined;
  onToggle: (task: Task, completed: boolean) => void;
  onDelete?: (task: Task) => void;
};

export function TaskItem({ task, category, tz, today, now, busy, meta, onToggle, onDelete }: Props) {
  const done = task.status === 'completed';
  const overdue = isOverdue(task, today, now);
  const dates = taskDateLabel(task, tz, today);
  const waitingFor = (meta?.prerequisites ?? []).filter((p) => p.status !== 'completed');
  const subtasks = meta && meta.subtasks_total > 0 ? meta : null;
  const recurring = Boolean(task.recurrence_id);
  return (
    <li className="flex items-start gap-s2 min-h-touch py-s2 px-s3 border-b border-divider last:border-b-0">
      <span className="grid place-items-center size-touch shrink-0">
        <input
          type="checkbox"
          checked={done}
          disabled={busy}
          onChange={(e) => onToggle(task, e.target.checked)}
          aria-label={`${done ? 'סימון כלא הושלמה' : 'סימון כהושלמה'}: ${task.title}`}
        />
      </span>
      <div className="flex-1 min-w-0 grid gap-s1 py-s2">
        <Link
          to={`/tasks/${task.id}`}
          className={cn('text-text break-words', done ? 'line-through text-secondary' : 'no-underline')}
        >
          {task.title}
          {done && <span className="sr-only"> (הושלמה)</span>}
        </Link>
        {(category || dates.length > 0 || overdue || task.status === 'in_progress' || recurring || subtasks || waitingFor.length > 0) && (
          <div className="flex flex-wrap items-center gap-s2 text-xs text-secondary">
            {category && <CategoryBadge category={category} />}
            {task.status === 'in_progress' && <span className="rounded-full bg-blue text-ink px-s2">בתהליך</span>}
            {dates.map((d) => (
              <span key={d}>{d}</span>
            ))}
            {overdue && <span className="font-bold text-danger">⚠ באיחור</span>}
            {recurring && (
              <span className="inline-flex items-center gap-s1">
                <Repeat className="size-4" aria-hidden={true} />
                חוזרת
              </span>
            )}
            {subtasks && (
              <span className="inline-flex items-center gap-s1">
                <ListTree className="size-4" aria-hidden={true} />
                <span>
                  תתי-משימות {subtasks.subtasks_done}/{subtasks.subtasks_total}
                </span>
              </span>
            )}
            {waitingFor.length > 0 && (
              <span className="inline-flex items-center gap-s1 rounded-full bg-butter text-ink px-s2">
                <Hourglass className="size-4" aria-hidden={true} />
                ממתינה ל: {waitingFor.map((p) => p.title).join(', ')}
              </span>
            )}
          </div>
        )}
      </div>
      {onDelete && (
        <button
          type="button"
          onClick={() => onDelete(task)}
          disabled={busy}
          aria-label={`מחיקה: ${task.title}`}
          className="grid place-items-center size-touch shrink-0 rounded-md bg-transparent border-0 text-secondary cursor-pointer hover:text-danger"
        >
          <Trash2 className="size-5" aria-hidden={true} />
        </button>
      )}
    </li>
  );
}
