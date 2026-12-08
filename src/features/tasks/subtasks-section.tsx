import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import type { Task } from '@/lib/database.types';
import { TASK_ERROR_TEXT, classifyTaskError, emptyTaskForm, formToFields } from '@shared/tasks';
import { useSubtasks, useTaskMutations } from './api';

/** S05 subtasks: one level, same owner. Completing the parent does not complete them (no auto-completion). */
export function SubtasksSection({ parent, tz }: { parent: Task; tz: string }) {
  const subtasks = useSubtasks(parent.id);
  const m = useTaskMutations();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const list = subtasks.data ?? [];
  const done = list.filter((s) => s.status === 'completed').length;

  const add = async () => {
    setError(null);
    if (!title.trim()) {
      setError('יש להזין שם לתת-המשימה');
      return;
    }
    try {
      await m.save.mutateAsync({
        id: null,
        fields: { ...formToFields({ ...emptyTaskForm, title }, tz), parent_id: parent.id },
        expectedVersion: null,
      });
      setTitle('');
    } catch (e) {
      setError(TASK_ERROR_TEXT[classifyTaskError(e)]);
    }
  };

  const toggle = (task: Task, completed: boolean) =>
    m.complete.mutate({ task, completed }, { onError: (e) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] }) });

  return (
    <section aria-labelledby="subtasks-title" className="grid gap-s3 border border-divider rounded-lg p-s4">
      <h2 id="subtasks-title" className="text-sub m-0">
        תתי-משימות {list.length > 0 && <span className="text-secondary text-sm font-normal">({done} מתוך {list.length} הושלמו)</span>}
      </h2>
      {subtasks.isPending ? (
        <Loading label="טוען תתי-משימות…" />
      ) : subtasks.isError ? (
        <ErrorNotice onRetry={() => void subtasks.refetch()}>לא הצלחנו לטעון את תתי-המשימות.</ErrorNotice>
      ) : list.length === 0 ? (
        <p className="m-0 text-sm text-secondary">אפשר לפרק את המשימה לצעדים קטנים.</p>
      ) : (
        <ul className="list-none m-0 p-0" data-testid="subtask-list">
          {list.map((s) => {
            const isDone = s.status === 'completed';
            return (
              <li key={s.id} className="flex items-center gap-s2 min-h-touch border-b border-divider last:border-b-0">
                <span className="grid place-items-center size-touch shrink-0">
                  <input
                    type="checkbox"
                    checked={isDone}
                    disabled={m.complete.isPending}
                    onChange={(e) => toggle(s, e.target.checked)}
                    aria-label={`${isDone ? 'סימון כלא הושלמה' : 'סימון כהושלמה'}: ${s.title}`}
                  />
                </span>
                <Link to={`/tasks/${s.id}`} className={cn('flex-1 break-words text-text', isDone ? 'line-through text-secondary' : 'no-underline')}>
                  {s.title}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <form
        noValidate
        className="flex gap-s2 items-start"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="flex-1 grid gap-s1">
          <label htmlFor="subtask-add" className="sr-only">
            תת-משימה חדשה
          </label>
          <input
            id="subtask-add"
            value={title}
            maxLength={200}
            placeholder="תת-משימה חדשה"
            onChange={(e) => setTitle(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'subtask-add-error' : undefined}
            className="w-full min-h-touch rounded-md border border-control-border bg-panel text-text px-s3 py-s2"
          />
          {error && (
            <p id="subtask-add-error" className="m-0 text-sm text-danger" role="alert">
              {error}
            </p>
          )}
        </div>
        <Button type="submit" variant="secondary" loading={m.save.isPending}>
          הוספה
        </Button>
      </form>
    </section>
  );
}
