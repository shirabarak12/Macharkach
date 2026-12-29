import { NO_NAME, type Person, type SharedTask } from '@shared/groups';
import { TASK_ERROR_TEXT, classifyTaskError } from '@shared/tasks';

export const sharedErrorText = (e: unknown) => {
  const kind = classifyTaskError(e);
  if (kind === 'conflict') return 'מישהו מהקבוצה שינה את זה באותו זמן. הרשימה עודכנה, ואפשר לנסות שוב.';
  if (kind === 'not_found') return 'זה כבר לא נמצא בקבוצה. ייתכן שנמחק.';
  return TASK_ERROR_TEXT[kind];
};

export const personName = (people: Person[], id: string | null) => people.find((p) => p.id === id)?.name ?? NO_NAME;

export function assigneeText(task: SharedTask, people: Person[], me: string): string {
  if (!task.assignee_id) return 'בלי אחראי';
  if (task.assignment === 'pending') return task.assignee_id === me ? 'בקשה שמחכה לתשובה' : `מחכה לתשובה של ${personName(people, task.assignee_id)}`;
  return task.assignee_id === me ? 'אצלי' : `אצל ${personName(people, task.assignee_id)}`;
}
