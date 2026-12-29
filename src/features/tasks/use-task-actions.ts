import { useToast } from '@/components/ui/toast';
import type { Task } from '@/lib/types';
import { TASK_ERROR_TEXT, classifyTaskError } from '@shared/tasks';
import { useTaskMutations } from './api';

export const removedText = (task: Task) =>
  task.shared_task_id && task.status !== 'completed' ? 'המשימה חזרה לקבוצה, בלי אחראי.' : 'המשימה הועברה לסל המחזור.';

/** Complete / delete with immediate Undo, shared by the task list and home. */
export function useTaskActions() {
  const m = useTaskMutations();
  const toast = useToast();

  const toggle = (task: Task, completed: boolean) => {
    m.complete.mutate(
      { task, completed },
      {
        onSuccess: () => toast.show({ text: completed ? 'כל הכבוד! המשימה סומנה כהושלמה.' : 'המשימה סומנה כלא הושלמה.' }),
        onError: (e) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] }),
      },
    );
  };

  const remove = (task: Task) => {
    m.remove.mutate(task, {
      onSuccess: () =>
        toast.show({
          text: removedText(task),
          actionLabel: 'ביטול',
          onAction: () =>
            m.restore.mutate(task.id, {
              onSuccess: () => toast.show({ text: 'המשימה הוחזרה.' }),
              onError: (e) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] }),
            }),
        }),
      onError: (e) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] }),
    });
  };

  const busy = m.complete.isPending || m.remove.isPending || m.restore.isPending;
  return { toggle, remove, busy };
}
