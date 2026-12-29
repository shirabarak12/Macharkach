import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarArrowUp, ChartNoAxesColumn } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useCategories } from '@/features/categories/api';
import { useTaskList, useTaskMutations } from '@/features/tasks/api';
import { TaskItem } from '@/features/tasks/task-item';
import { useTaskActions } from '@/features/tasks/use-task-actions';
import { useUnsaved } from '@/features/tasks/use-unsaved';
import { useToday } from '@/features/tasks/use-today';
import { cn } from '@/lib/cn';
import { TASK_ERROR_TEXT, classifyTaskError, emptyTaskForm, formToFields, progressText } from '@shared/tasks';

/** S03: today's tasks (planned for today or due today) and quick add (FR04). Never invents tasks. */
export function TodayTasks() {
  const { tz, today, now } = useToday();
  const list = useTaskList({ query: '', categoryId: null, status: null, date: 'today', deleted: false, today, pageSize: 100 });
  const categories = useCategories();
  const actions = useTaskActions();
  const m = useTaskMutations();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const tasks = list.data?.pages.flat() ?? [];
  const done = tasks.filter((t) => t.status === 'completed').length;
  const byId = new Map((categories.data ?? []).map((c) => [c.id, c]));

  const add = async () => {
    setError(null);
    if (!title.trim()) {
      setError('יש להזין שם משימה');
      inputRef.current?.focus();
      return;
    }
    try {
      await m.save.mutateAsync({
        id: null,
        fields: formToFields({ ...emptyTaskForm, title, scheduledDate: today }, tz),
        expectedVersion: null,
      });
      setTitle('');
      toast.show({ text: 'המשימה נוספה להיום.' });
    } catch (e) {
      setError(TASK_ERROR_TEXT[classifyTaskError(e)]);
    }
  };

  const unsaved = useUnsaved(title.trim() !== '', () => void add());

  return (
    <section aria-labelledby="today-title" className="grid gap-s3">
      <div className="flex items-center justify-between gap-s2">
        <h2 id="today-title" className="text-sub">
          המשימות של היום
        </h2>
        <Link to="/tasks" className="min-h-touch inline-flex items-center">
          לכל המשימות
        </Link>
      </div>

      <form
        noValidate
        className="flex gap-s2 items-start"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="flex-1 grid gap-s1">
          <label htmlFor="quick-add" className="sr-only">
            משימה חדשה להיום
          </label>
          <input
            ref={inputRef}
            id="quick-add"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="משימה חדשה להיום…"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'quick-add-error' : undefined}
            className="w-full min-h-touch rounded-md border border-control-border bg-panel text-text px-s3"
          />
          {error && (
            <p id="quick-add-error" role="alert" className="m-0 text-sm text-danger">
              ⚠ {error}
            </p>
          )}
        </div>
        <Button type="submit" variant="primary" loading={m.save.isPending}>
          הוספה
        </Button>
      </form>

      {list.isPending ? (
        <Loading label="טוען את המשימות של היום…" />
      ) : list.isError ? (
        <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את המשימות של היום.</ErrorNotice>
      ) : tasks.length === 0 ? (
        <p className="m-0 bg-panel border border-divider rounded-lg p-s4 text-center">
          אין משימות להיום. אפשר להוסיף משימה למעלה.
        </p>
      ) : (
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="today-list">
          {tasks.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              category={t.category_id ? byId.get(t.category_id) : undefined}
              tz={tz}
              today={today}
              now={now}
              busy={actions.busy}
              onToggle={actions.toggle}
            />
          ))}
        </ul>
      )}
      {tasks.length - done > 1 && (
        <Link to="/tasks/postpone" state={{ from: '/' }} className={cn(buttonClasses('outline'), 'w-fit')}>
          <CalendarArrowUp className="size-5" aria-hidden={true} />
          מחרכך לכמה משימות
        </Link>
      )}
      {tasks.length > 0 && !list.hasNextPage && (
        <p className="m-0 font-bold" data-testid="progress">
          {progressText(done, tasks.length)}
        </p>
      )}
      <Link to="/progress" className={cn(buttonClasses('outline'), 'w-fit')}>
        <ChartNoAxesColumn className="size-5" aria-hidden={true} />
        ההתקדמות שלי
      </Link>
      {unsaved.dialog}
    </section>
  );
}
