import { Link, useLocation } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useToday } from '@/features/tasks/use-today';
import { cn } from '@/lib/cn';
import type { GroupDetails, SharedTask } from '@shared/groups';
import { dayLabel } from '@shared/tasks';
import { useGroupMutations } from './api';
import { SharedTaskForm } from './shared-task-form';
import { assigneeText, personName, sharedErrorText } from './shared-text';

type Props = { task: SharedTask; group: GroupDetails; me: string; editing: boolean; onEdit: (on: boolean) => void; onDirty: (on: boolean) => void };

/** S12: one task of the group. */
export function SharedTaskItem({ task, group, me, editing, onEdit, onDirty }: Props) {
  const m = useGroupMutations();
  const toast = useToast();
  const { today } = useToday();
  const { pathname } = useLocation();
  const done = task.completed_at !== null;
  const mine = task.assignee_id === me;
  const late = !done && task.due_date !== null && task.due_date < today;
  const busy = m.complete.isPending || m.assign.isPending || m.answer.isPending || m.remove.isPending;
  const failed = { onError: (e: unknown) => toast.show({ text: sharedErrorText(e) }) };
  const remove = () =>
    m.remove
      .mutateAsync(task)
      .then(() =>
        toast.show({ text: 'המשימה נמחקה מהקבוצה.', actionLabel: 'ביטול', onAction: () => m.restore.mutate(task.id, failed) }),
      )
      .catch(failed.onError);

  if (editing) {
    return (
      <li className="p-s4 border-b border-divider last:border-b-0">
        <SharedTaskForm task={task} group={group} onClose={() => onEdit(false)} onDirty={onDirty} />
      </li>
    );
  }
  return (
    <li className="flex items-start gap-s2 min-h-touch py-s2 px-s3 border-b border-divider last:border-b-0">
      <label className="grid place-items-center size-touch shrink-0 cursor-pointer">
        <input
          type="checkbox"
          checked={done}
          disabled={busy}
          onChange={(e) => m.complete.mutate({ task, done: e.target.checked }, failed)}
          aria-label={`${done ? 'סימון כלא הושלמה' : 'סימון כהושלמה'}: ${task.title}`}
        />
      </label>
      <div className="flex-1 min-w-0 grid gap-s1 py-s2">
        <p className={cn('m-0 break-words', done && 'line-through text-secondary')}>{task.title}</p>
        {task.description && <p className="m-0 text-sm whitespace-pre-wrap break-words">{task.description}</p>}
        <div className="flex flex-wrap items-center gap-s2 text-sm text-secondary">
          <span>{done ? `הושלמה על ידי ${personName(group.people, task.completed_by)}` : assigneeText(task, group.people, me)}</span>
          {!done && task.due_date && <span>עד {dayLabel(task.due_date, today)}</span>}
          {late && <span className="font-bold text-danger">⚠ באיחור</span>}
        </div>
        {!done && (
          <div className="flex flex-wrap gap-s2">
            {mine && task.assignment === 'pending' ? (
              <Answer task={task} />
            ) : mine ? (
              task.my_copy && (
                <Link to={`/tasks/${task.my_copy}`} state={{ from: pathname }} aria-label={`לתכנון ביומן שלי: ${task.title}`} className={buttonClasses('outline')}>
                  לתכנון ביומן שלי
                </Link>
              )
            ) : (
              <Button aria-label={`לקיחת המשימה: ${task.title}`} disabled={busy} onClick={() => m.assign.mutate({ task, to: me }, failed)}>
                לקיחת המשימה
              </Button>
            )}
            <Button aria-label={`עריכה והקצאה: ${task.title}`} onClick={() => onEdit(true)}>
              עריכה והקצאה
            </Button>
          </div>
        )}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() => void remove()}
        aria-label={`מחיקה: ${task.title}`}
        className="grid place-items-center size-touch shrink-0 rounded-md bg-transparent border-0 text-secondary cursor-pointer hover:text-danger"
      >
        <Trash2 className="size-5" aria-hidden={true} />
      </button>
    </li>
  );
}

/** Someone asked me to take it. Until I agree it is not in my own tasks. */
export function Answer({ task }: { task: SharedTask }) {
  const { answer } = useGroupMutations();
  const toast = useToast();
  const reply = (accept: boolean) =>
    answer.mutateAsync({ task, accept }).then(
      () => toast.show({ text: accept ? 'המשימה נוספה גם לרשימה הפרטית, ואפשר לתכנן אותה.' : 'המשימה חזרה לקבוצה, בלי אחראי.' }),
      (e: unknown) => toast.show({ text: sharedErrorText(e) }),
    );
  return (
    <>
      <Button variant="primary" aria-label={`אישור: ${task.title}`} disabled={answer.isPending} onClick={() => void reply(true)}>
        אישור
      </Button>
      <Button aria-label={`לא הפעם: ${task.title}`} disabled={answer.isPending} onClick={() => void reply(false)}>
        לא הפעם
      </Button>
    </>
  );
}
