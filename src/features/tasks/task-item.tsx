import { useId, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CalendarArrowUp, ChevronDown, ListChecks, Plus, Repeat, Trash2, Users } from 'lucide-react';
import type { Category, Task } from '@/lib/types';
import { cn } from '@/lib/cn';
import { CategoryBadge } from '@/features/categories/category-badge';
import { SubtasksPanel } from './subtasks-section';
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
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { pathname } = useLocation();
  const total = task.subtasks_total ?? 0;
  return (
    <li className="flex items-start gap-s2 min-h-touch py-s2 px-s3 border-b border-divider last:border-b-0">
      <label className="grid place-items-center size-touch shrink-0 cursor-pointer">
        <input
          type="checkbox"
          checked={done}
          disabled={busy}
          onChange={(e) => onToggle(task, e.target.checked)}
          aria-label={`${done ? 'סימון כלא הושלמה' : 'סימון כהושלמה'}: ${task.title}`}
        />
      </label>
      <div className="flex-1 min-w-0 grid gap-s1 py-s2">
        <Link
          to={`/tasks/${task.id}`}
          className={cn('text-text break-words', done ? 'line-through text-secondary' : 'no-underline')}
        >
          {task.title}
          {done && <span className="sr-only"> (הושלמה)</span>}
        </Link>
        {(category || task.urgency === 3 || dates.length > 0 || overdue || task.status === 'in_progress' || task.recurring || task.shared_group) && (
          <div className="flex flex-wrap items-center gap-s2 text-xs text-secondary">
            {category && <CategoryBadge category={category} />}
            {task.shared_group && (
              <span className="inline-flex items-center gap-s1">
                <Users className="size-4" aria-hidden={true} />
                {task.shared_group.name}
              </span>
            )}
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
            {overdue && <span className="font-bold text-danger">⚠ באיחור</span>}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-s4">
          {(total > 0 || !done) && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? panelId : undefined}
              aria-label={total > 0 ? undefined : `תתי-משימות: ${task.title}`}
              onClick={() => setOpen(!open)}
              className="inline-flex items-center gap-s1 w-fit min-h-touch pe-s2 bg-transparent border-0 text-sm text-text cursor-pointer"
            >
              {total > 0 ? <ListChecks className="size-4" aria-hidden={true} /> : <Plus className="size-4" aria-hidden={true} />}
              {total > 0 ? `${task.subtasks_done} מתוך ${total} תתי-משימות` : 'תתי-משימות'}
              {total > 0 && <ChevronDown className={cn('size-4', open && 'rotate-180')} aria-hidden={true} />}
            </button>
          )}
          {!done && (
            <Link
              to={`/tasks/postpone?ids=${task.id}`}
              state={{ from: pathname }}
              aria-label={`מחרכך: ${task.title}`}
              className="inline-flex items-center gap-s1 min-h-touch pe-s2 text-sm text-text no-underline"
            >
              <CalendarArrowUp className="size-4" aria-hidden={true} />
              מחרכך
            </Link>
          )}
        </div>
        {open && (
          <div id={panelId}>
            <SubtasksPanel task={task} tz={tz} />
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
