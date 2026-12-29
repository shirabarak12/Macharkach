import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Pencil, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import type { Task } from '@/lib/types';
import { TASK_ERROR_TEXT, classifyTaskError, emptyTaskForm, formToFields, taskToForm } from '@shared/tasks';
import { useSubtasks, useTaskMutations } from './api';

const MAX = 50;
const iconButton = 'grid place-items-center size-touch shrink-0 rounded-md bg-transparent border-0 text-secondary cursor-pointer';

/** `text` belongs to the task screen, so that a name typed without pressing "הוספה" is saved together with the task. */
type InputProps = { text: string; onText: (text: string) => void };

/** The same subtasks right under their task in a list, so that marking one does not need the task's own page. */
export function SubtasksPanel({ task, tz }: { task: Task; tz: string }) {
  const [text, setText] = useState('');
  return (
    <div role="group" aria-label={`תתי-משימות של ${task.title}`} className="bg-bg rounded-md px-s3 py-s2 grid gap-s2">
      <SavedSubtasks taskId={task.id} tz={tz} text={text} onText={setText} />
    </div>
  );
}

/** Subtasks on the task's page. */
export function SubtasksSection(props: InputProps & { taskId: string; tz: string }) {
  const list = useSubtasks(props.taskId).data ?? [];
  return (
    <Frame done={list.filter((s) => s.status === 'completed').length} total={list.length}>
      <SavedSubtasks {...props} />
      <Link to={`/tasks/${props.taskId}/steps`} className="inline-flex items-center gap-s2 min-h-touch w-fit">
        <Sparkles className="size-5" aria-hidden={true} />
        הצעה לפירוק מה-AI
      </Link>
    </Frame>
  );
}

/** Subtasks of a saved task. Every change here is saved at once. */
function SavedSubtasks({ taskId, tz, ...input }: InputProps & { taskId: string; tz: string }) {
  const subtasks = useSubtasks(taskId);
  const m = useTaskMutations();
  const toast = useToast();
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const list = subtasks.data ?? [];
  const onError = (e: unknown) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] });

  const rename = (task: Task) => {
    const title = editing?.title.trim() ?? '';
    setEditing(null);
    if (!title || title === task.title) return;
    m.save.mutate({ id: task.id, fields: formToFields({ ...taskToForm(task, tz), title }, tz), expectedVersion: task.version }, { onError });
  };
  const remove = (task: Task) =>
    m.remove.mutate(task, {
      onSuccess: () =>
        toast.show({ text: 'תת-המשימה נמחקה.', actionLabel: 'ביטול', onAction: () => m.restore.mutate(task.id, { onError }) }),
      onError,
    });

  return (
    <>
      {subtasks.isPending ? (
        <Loading label="טוען תתי-משימות…" />
      ) : subtasks.isError ? (
        <ErrorNotice onRetry={() => void subtasks.refetch()}>לא הצלחנו לטעון את תתי-המשימות.</ErrorNotice>
      ) : (
        <ul className="list-none m-0 p-0" data-testid="subtask-list">
          {list.map((s) => {
            const done = s.status === 'completed';
            return (
              <Row key={s.id}>
                <label className="grid place-items-center size-touch shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={done}
                    disabled={m.complete.isPending}
                    onChange={(e) => m.complete.mutate({ task: s, completed: e.target.checked }, { onError })}
                    aria-label={`${done ? 'סימון כלא הושלמה' : 'סימון כהושלמה'}: ${s.title}`}
                  />
                </label>
                {editing?.id === s.id ? (
                  <input
                    autoFocus
                    value={editing.title}
                    maxLength={200}
                    aria-label={`שם חדש: ${s.title}`}
                    onChange={(e) => setEditing({ id: s.id, title: e.target.value })}
                    onBlur={() => rename(s)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        rename(s);
                      }
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    className="flex-1 w-0 min-w-0 min-h-touch rounded-md border border-control-border bg-panel text-text px-s3"
                  />
                ) : (
                  <>
                    <span className={cn('flex-1 min-w-0 break-words', done && 'line-through text-secondary')}>{s.title}</span>
                    <button type="button" className={iconButton} aria-label={`שינוי שם: ${s.title}`} onClick={() => setEditing({ id: s.id, title: s.title })}>
                      <Pencil className="size-5" aria-hidden={true} />
                    </button>
                    <DeleteButton title={s.title} disabled={m.remove.isPending} onClick={() => remove(s)} />
                  </>
                )}
              </Row>
            );
          })}
        </ul>
      )}
      <AddSubtask
        {...input}
        full={list.length >= MAX}
        busy={m.save.isPending}
        onAdd={(title) =>
          m.save.mutate(
            { id: null, fields: newSubtask(taskId, title, tz), expectedVersion: null },
            { onSuccess: () => input.onText(''), onError },
          )
        }
      />
    </>
  );
}

export function newSubtask(taskId: string, title: string, tz: string) {
  return { ...formToFields({ ...emptyTaskForm, title }, tz), parent_id: taskId };
}

/** Subtasks of a task that was not saved yet: only names, saved together with it. */
export function DraftSubtasks({ titles, onTitles, ...input }: InputProps & { titles: string[]; onTitles: (titles: string[]) => void }) {
  return (
    <Frame done={0} total={titles.length}>
      <ul className="list-none m-0 p-0" data-testid="subtask-list">
        {titles.map((title, i) => (
          <Row key={`${i}-${title}`}>
            <span className="flex-1 min-w-0 break-words ps-s3">{title}</span>
            <DeleteButton title={title} onClick={() => onTitles(titles.filter((_, x) => x !== i))} />
          </Row>
        ))}
      </ul>
      <AddSubtask
        {...input}
        full={titles.length >= MAX}
        onAdd={(title) => {
          onTitles([...titles, title]);
          input.onText('');
        }}
      />
    </Frame>
  );
}

function Frame({ done, total, children }: { done: number; total: number; children: ReactNode }) {
  return (
    <fieldset className="grid gap-s2 border border-divider rounded-lg p-s4 m-0 min-w-0">
      <legend className="font-bold px-s1">תתי-משימות</legend>
      {total > 0 ? (
        <p className="m-0 text-sm text-secondary">
          {done} מתוך {total} הושלמו
        </p>
      ) : (
        <p className="m-0 text-sm text-secondary">אפשר לפרק את המשימה לצעדים קטנים.</p>
      )}
      {children}
    </fieldset>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <li className="flex items-center gap-s1 min-h-touch border-b border-divider last:border-b-0">{children}</li>;
}

function DeleteButton({ title, disabled, onClick }: { title: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={cn(iconButton, 'hover:text-danger')} aria-label={`מחיקה: ${title}`} disabled={disabled} onClick={onClick}>
      <Trash2 className="size-5" aria-hidden={true} />
    </button>
  );
}

/** Not a form of its own: it sits inside the task's form, and Enter adds a subtask instead of saving the task. */
function AddSubtask({ text, onText, full, busy, onAdd }: InputProps & { full: boolean; busy?: boolean; onAdd: (title: string) => void }) {
  if (full) return <p className="m-0 text-sm text-secondary">אפשר להוסיף עד {MAX} תתי-משימות.</p>;
  const add = () => {
    if (text.trim() && !busy) onAdd(text.trim());
  };
  return (
    <div className="flex gap-s2 items-center">
      <input
        value={text}
        maxLength={200}
        aria-label="תת-משימה חדשה"
        placeholder="תת-משימה חדשה"
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
        className="flex-1 w-0 min-w-0 min-h-touch rounded-md border border-control-border bg-panel text-text px-s3 py-s2"
      />
      <Button variant="outline" loading={busy} onClick={add}>
        הוספה
      </Button>
    </div>
  );
}
