import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import type { Task } from '@/lib/database.types';
import { TASK_ERROR_TEXT, classifyTaskError } from '@shared/tasks';
import { useTaskMutations } from './api';

/** Number of tasks waiting for the deleted task (MK428 detail). */
export function dependentsCount(e: unknown): number {
  const d = typeof e === 'object' && e !== null && 'details' in e ? Number((e as { details: unknown }).details) : NaN;
  return Number.isFinite(d) && d > 0 ? d : 1;
}

export function dependentsText(n: number): string {
  return n === 1 ? 'משימה אחת ממתינה למשימה הזאת.' : `${n} משימות ממתינות למשימה הזאת.`;
}

/** Complete / delete with immediate Undo, shared by the task list and home. Render `dialog` once. */
export function useTaskActions() {
  const m = useTaskMutations();
  const toast = useToast();
  const [blocked, setBlocked] = useState<{ task: Task; count: number } | null>(null);

  const toggle = (task: Task, completed: boolean) => {
    m.complete.mutate(
      { task, completed },
      {
        onSuccess: () => toast.show({ text: completed ? 'כל הכבוד! המשימה סומנה כהושלמה.' : 'המשימה סומנה כלא הושלמה.' }),
        onError: (e) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] }),
      },
    );
  };

  const remove = (task: Task, removeDependencies = false) => {
    m.remove.mutate(
      { task, removeDependencies },
      {
        onSuccess: () => {
          setBlocked(null);
          toast.show({
            text: removeDependencies ? 'המשימה הועברה לסל המחזור והתלות הוסרה.' : 'המשימה הועברה לסל המחזור.',
            actionLabel: 'ביטול',
            onAction: () =>
              m.restore.mutate(task.id, {
                onSuccess: () => toast.show({ text: 'המשימה הוחזרה.' }),
                onError: (e) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] }),
              }),
          });
        },
        onError: (e) => {
          // A prerequisite: ask before removing the dependency (PRD FR02).
          if (classifyTaskError(e) === 'has_dependents') setBlocked({ task, count: dependentsCount(e) });
          else toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] });
        },
      },
    );
  };

  const dialog = (
    <ConfirmDialog
      open={blocked !== null}
      title="למחוק משימה שמשימות אחרות ממתינות לה?"
      confirmLabel="מחיקה והסרת התלות"
      danger
      busy={m.remove.isPending}
      onConfirm={() => blocked && remove(blocked.task, true)}
      onCancel={() => setBlocked(null)}
    >
      <p className="m-0">
        {blocked ? dependentsText(blocked.count) : ''} אם ממשיכים, המשימה תעבור לסל המחזור והתלות תוסר מהמשימות שממתינות לה.
      </p>
    </ConfirmDialog>
  );

  const busy = m.complete.isPending || m.remove.isPending || m.restore.isPending;
  return { toggle, remove: (task: Task) => remove(task), busy, dialog };
}
