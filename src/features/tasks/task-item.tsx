import { Link } from 'react-router-dom';
import { ListChecks, Repeat, Trash2 } from 'lucide-react';
import type { Category, Task } from '@/lib/types';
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
  onToggle: (task: Task, completed: boolean) => void;
  onDelete?: (task: Task) => void;
};

export function TaskItem({ task, category, tz, today, now, busy, onToggle, onDelete }: Props) {
  const done = task.status === 'completed';
  const overdue = isOverdue(task, today, now);
  const dates = taskDateLabel(task, tz, today);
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
        {(category || task.urgency === 3 || dates.length > 0 || overdue || task.status === 'in_progress' || task.recurring || Boolean(task.subtasks_total)) && (
          <div className="flex flex-wrap items-center gap-s2 text-xs text-secondary">
            {category && <CategoryBadge category={category} />}
            {task.status === 'in_progress' && <span className="rounded-full bg-blue text-ink px-s2">בתהליך</span>}
            {task.urgency === 3 && <span className="font-bold text-text">דחיפות גבוהה</span>}
            {dates.map((d) => (
              <span key={d}>{d}</span>
            ))}
            {task.recurring && (
              <span className="inline-flex items-center gap-s1">
                <Repeat className="size-4" aria-hidden={true} />
                חוזרת
              </span>
            )}
            {Boolean(task.subtasks_total) && (
              <span className="inline-flex items-center gap-s1">
                <ListChecks className="size-4" aria-hidden={true} />
                {task.subtasks_done} מתוך {task.subtasks_total} תתי-משימות
              </span>
            )}
            {overdue && <span className="font-bold text-danger">⚠ באיחור</span>}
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
