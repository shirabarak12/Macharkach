// "מחרכך" (FR08) and copying a day (FR09).
import { z } from 'zod';
import { sameTask } from './brain-dump';
import { DEFAULT_TASK_MINUTES, moveTask } from './calendar';
import { dueDay, priority, takeSlot, type PlannableTask } from './planning';
import { formatDay } from './recurrence';
import { emptyTaskForm, formToFields, taskToForm, type TaskFields, type TaskForm, type TaskRow } from './tasks';
import { addDays, isValidDay } from './zoned';

/** From the fourth one in a day, another way is offered. It never blocks. */
export const POSTPONEMENTS_A_DAY = 3;

/** A later day, or no day. Another hour on the same day is not a postponement. The database counts by the same rule. */
export const isPostponement = (from: string, to: string) => from !== '' && (to === '' || to > from);

/** A word when the new time is after "must be done by". */
export function lateWarning(form: TaskForm): string | null {
  const { scheduledDate: day, scheduledTime: time, dueDate, dueTime } = form;
  if (!day || !dueDate) return null;
  const late = day > dueDate || (day === dueDate && time !== '' && dueTime !== '' && time > dueTime);
  return late ? `זה אחרי ״חייב להסתיים עד״ (${formatDay(dueDate)}${dueTime && ` ${dueTime}`}).` : null;
}

export type Target = { day: string; time: string }; // both empty: no date
/** The task on its new day. "Must be done by" and the length stay. */
export const postponed = (t: TaskRow, to: Target, tz: string): TaskForm => moveTask(taskToForm(t, tz), to.time ? `${to.day}T${to.time}` : to.day);

export function whereText({ day, time }: Target, today: string): string {
  if (!day) return 'ללא תאריך';
  const label = day === today ? 'היום' : day === addDays(today, 1) ? 'מחר' : formatDay(day);
  return time ? `${label} ${time}` : label;
}

// ---- A time that the AI suggests ----
export type FreeDay = { day: string; slots: Array<{ from: number; to: number }> };
export type Suggestion = Target & { taskId: string; reason: string };
export type Suggestions = { byAi: boolean; items: Suggestion[] };
export const whenOutputSchema = z.object({ items: z.array(z.object({ ref: z.number(), day: z.string(), start: z.string().nullish(), reason: z.string() })) });

/** Places every task: where the AI said when that is really free, otherwise on the first day with room, before its due date if possible. */
export function suggestTimes(tasks: PlannableTask[], choices: z.infer<typeof whenOutputSchema>['items'], days: FreeDay[], tz: string): Suggestion[] {
  const free = days.map((d) => ({ day: d.day, slots: d.slots.map((s) => ({ ...s })) }));
  const order = tasks.map((task, ref) => ({ task, choice: choices.find((c) => c.ref === ref) }));
  const today = days[0]?.day ?? '';
  order.sort((a, b) => priority(b.task, { today, tz }).score - priority(a.task, { today, tz }).score);
  return order.map(({ task, choice }) => {
    const minutes = task.duration_minutes ?? DEFAULT_TASK_MINUTES;
    const due = dueDay(task, tz) ?? '9999';
    const wanted = free.find((d) => d.day === choice?.day);
    const rest = [...free.filter((d) => d.day <= due), ...free.filter((d) => d.day > due)];
    for (const d of wanted ? [wanted, ...rest] : rest) {
      const time = takeSlot(d.slots, minutes, d === wanted ? (choice?.start ?? null) : null);
      if (time) return { taskId: task.id, day: d.day, time, reason: d === wanted && choice ? choice.reason.trim().slice(0, 200) : 'הזמן הפנוי הראשון שמתאים' };
    }
    // No free hours at all, or none were set: only a day.
    const day = wanted?.day ?? rest[0]?.day ?? '';
    return { taskId: task.id, day: isValidDay(day) ? day : '', time: '', reason: wanted && choice ? choice.reason.trim().slice(0, 200) : 'היום הקרוב, בלי שעה' };
  });
}

// ---- Copying a day ----
/** A copy is a new task: the starting status, no "must be done by", and not part of a series. */
export function copyOf(t: TaskRow, day: string, keepHour: boolean, subtasks: string[], tz: string): TaskFields {
  const { title, description, categoryId, urgency, durationMinutes, scheduledTime } = taskToForm(t, tz);
  const form = { ...emptyTaskForm, title, description, categoryId, urgency, durationMinutes, scheduledDate: day, scheduledTime: keepHour ? scheduledTime : '' };
  return { ...formToFields(form, tz), ...(subtasks.length && { subtasks }) };
}

export const alreadyThere = (title: string, titles: string[]) => titles.find((t) => t.trim() === title.trim() || sameTask(t, title));

const code = (error: unknown) => (typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '');
export const moveErrorText = (error: unknown): string =>
  ({
    MK409: 'משהו השתנה בינתיים. עוד לא נשמר כלום. הרשימה התעדכנה, ואפשר לנסות שוב.',
    MK404: 'אחת המשימות כבר לא קיימת. עוד לא נשמר כלום. הרשימה התעדכנה, ואפשר לנסות שוב.',
    MK426: 'אפשר לבחור תאריך מהיום והלאה.',
  })[code(error)] ?? 'לא הצלחנו לשמור. עוד לא השתנה כלום, ואפשר לנסות שוב.';
