import { z } from 'zod';
import { isValidDay, isValidTime, utcToZoned, zonedToUtcIso } from './zoned';

export const TASK_STATUSES = [
  { id: 'not_started', label: 'טרם התחילה' },
  { id: 'in_progress', label: 'בתהליך' },
  { id: 'completed', label: 'הושלמה' },
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number]['id'];

export const LEVELS = [
  { id: 1, label: 'נמוכה' },
  { id: 2, label: 'רגילה' },
  { id: 3, label: 'גבוהה' },
] as const;

/** One colour for each default category (design.md 2.3); new categories choose from the same 12. */
export const CATEGORY_COLORS = [
  { id: 'work', label: 'כחול' },
  { id: 'home', label: 'צהוב' },
  { id: 'study', label: 'סגול' },
  { id: 'couple', label: 'ורוד' },
  { id: 'family', label: 'אפרסק' },
  { id: 'health', label: 'ירוק בהיר' },
  { id: 'money', label: 'ירוק' },
  { id: 'errands', label: 'טורקיז' },
  { id: 'leisure', label: 'כתום' },
  { id: 'self', label: 'לילך' },
  { id: 'growth', label: 'חול' },
  { id: 'general', label: 'אפור' },
] as const;
export type CategoryColor = (typeof CATEGORY_COLORS)[number]['id'];

export const DATE_FILTERS = [
  { id: 'today', label: 'היום' },
  { id: 'week', label: '7 הימים הקרובים' },
  { id: 'overdue', label: 'באיחור' },
  { id: 'none', label: 'ללא תאריך' },
] as const;
export type DateFilter = (typeof DATE_FILTERS)[number]['id'];

const optionalDay = z
  .string()
  .refine((v) => v === '' || isValidDay(v), { message: 'התאריך לא תקין' });
const optionalTime = z
  .string()
  .refine((v) => v === '' || isValidTime(v), { message: 'השעה לא תקינה' });
const level = z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable();

export const taskFormSchema = z
  .object({
    title: z.string().trim().min(1, 'יש להזין שם משימה').max(200, 'השם ארוך מדי (עד 200 תווים)'),
    description: z.string().max(5000, 'התיאור ארוך מדי'),
    categoryId: z.string().nullable(),
    status: z.enum(['not_started', 'in_progress', 'completed']),
    urgency: level,
    dueDate: optionalDay,
    dueTime: optionalTime,
    scheduledDate: optionalDay,
    scheduledTime: optionalTime,
    durationMinutes: z
      .number({ error: 'יש להזין מספר דקות' })
      .int('יש להזין מספר שלם')
      .min(1, 'משך חייב להיות לפחות דקה')
      .max(10080, 'משך ארוך מדי')
      .nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.dueTime && !v.dueDate) ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'יש לבחור תאריך לשעה הזאת' });
    if (v.scheduledTime && !v.scheduledDate)
      ctx.addIssue({ code: 'custom', path: ['scheduledDate'], message: 'יש לבחור תאריך לשעה הזאת' });
  });

export type TaskForm = z.infer<typeof taskFormSchema>;

export const emptyTaskForm: TaskForm = {
  title: '',
  description: '',
  categoryId: null,
  status: 'not_started',
  urgency: null,
  dueDate: '',
  dueTime: '',
  scheduledDate: '',
  scheduledTime: '',
  durationMinutes: null,
};

export const PAST_DATE_TEXT = 'אפשר לבחור תאריך מהיום והלאה';

/** Dates before today that were chosen now. A date that passed since it was saved may stay. */
export function pastDates(form: TaskForm, saved: TaskForm, today: string): Array<'scheduledDate' | 'dueDate'> {
  return (['scheduledDate', 'dueDate'] as const).filter((f) => form[f] !== '' && form[f] < today && form[f] !== saved[f]);
}

/** The editable fields sent to task_save. */
export type TaskFields = {
  title: string;
  description: string | null;
  category_id: string | null;
  status: TaskStatus;
  urgency: number | null;
  due_date: string | null;
  due_at: string | null;
  scheduled_date: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  duration_minutes: number | null;
  timezone: string;
  /** Used only when a task is created. */
  parent_id?: string;
  subtasks?: string[];
};

export type TaskRow = {
  id: string;
  title: string;
  description: string | null;
  category_id: string | null;
  status: TaskStatus | string;
  urgency: number | null;
  due_date: string | null;
  due_at: string | null;
  scheduled_date: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  duration_minutes: number | null;
  timezone: string | null;
  deleted_at: string | null;
  completed_at: string | null;
  created_at: string;
  version: number;
};

/** Form -> fields. "When" (scheduled) and "must be done by" (due) are independent (FR02). */
export function formToFields(form: TaskForm, timeZone: string): TaskFields {
  const dueAt = form.dueDate && form.dueTime ? zonedToUtcIso(form.dueDate, form.dueTime, timeZone) : null;
  const start =
    form.scheduledDate && form.scheduledTime ? zonedToUtcIso(form.scheduledDate, form.scheduledTime, timeZone) : null;
  const end =
    start && form.durationMinutes ? new Date(Date.parse(start) + form.durationMinutes * 60_000).toISOString() : null;
  return {
    title: form.title.trim(),
    description: form.description.trim() || null,
    category_id: form.categoryId || null,
    status: form.status,
    urgency: form.urgency,
    due_date: form.dueDate && !form.dueTime ? form.dueDate : null,
    due_at: dueAt,
    scheduled_date: form.scheduledDate && !form.scheduledTime ? form.scheduledDate : null,
    scheduled_start: start,
    scheduled_end: end,
    duration_minutes: form.durationMinutes,
    timezone: timeZone,
  };
}

export function taskToForm(t: TaskRow, timeZone: string): TaskForm {
  const due = t.due_at ? utcToZoned(t.due_at, timeZone) : null;
  const sched = t.scheduled_start ? utcToZoned(t.scheduled_start, timeZone) : null;
  const status = (['not_started', 'in_progress', 'completed'] as const).find((s) => s === t.status) ?? 'not_started';
  const lvl = (n: number | null) => (n === 1 || n === 2 || n === 3 ? n : null);
  return {
    title: t.title,
    description: t.description ?? '',
    categoryId: t.category_id,
    status,
    urgency: lvl(t.urgency),
    dueDate: due ? due.day : (t.due_date ?? ''),
    dueTime: due ? due.time : '',
    scheduledDate: sched?.day ?? t.scheduled_date ?? '',
    scheduledTime: sched?.time ?? '',
    durationMinutes: t.duration_minutes,
  };
}

/** "היום" or "20.12". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'היום';
  const [, m, d] = day.split('-');
  return `${Number(d)}.${Number(m)}`;
}

/** Short Hebrew label for a task's dates in lists, e.g. "היום 09:00" and "עד 20.12". */
export function taskDateLabel(t: TaskRow, timeZone: string, today: string): string[] {
  const fmtDay = (day: string) => dayLabel(day, today);
  const labels: string[] = [];
  if (t.scheduled_start) {
    const z = utcToZoned(t.scheduled_start, timeZone);
    labels.push(`${fmtDay(z.day)} ${z.time}`);
  } else if (t.scheduled_date) {
    labels.push(fmtDay(t.scheduled_date));
  }
  if (t.due_at) {
    const z = utcToZoned(t.due_at, timeZone);
    labels.push(`עד ${fmtDay(z.day)} ${z.time}`);
  } else if (t.due_date) {
    labels.push(`עד ${fmtDay(t.due_date)}`);
  }
  return labels;
}

/** Fields under "more details"; the section opens by itself when one of them is filled. */
export function hasDetails(f: TaskForm): boolean {
  return Boolean(f.description || f.dueDate || f.dueTime || f.durationMinutes || f.urgency || f.status !== 'not_started');
}

/** The home progress line (FR04), e.g. "הושלמו 2 מתוך 5". */
export function progressText(done: number, total: number): string {
  if (done === total) return total === 1 ? 'המשימה של היום הושלמה' : `כל ${total} המשימות של היום הושלמו`;
  return done === 1 ? `הושלמה 1 מתוך ${total}` : `הושלמו ${done} מתוך ${total}`;
}

export function isOverdue(t: TaskRow, today: string, now: Date): boolean {
  if (t.status === 'completed') return false;
  if (t.due_at) return Date.parse(t.due_at) < now.getTime();
  return Boolean(t.due_date && t.due_date < today);
}

/** Maps RPC errors to Hebrew messages. Conflicts are reported, never silently overwritten. */
export type TaskErrorKind = 'conflict' | 'order' | 'past' | 'not_found' | 'invalid' | 'network' | 'unknown';

export function classifyTaskError(error: unknown): TaskErrorKind {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  const message = typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : '';
  if (code === 'MK409') return 'conflict';
  if (code === 'MK425') return 'order';
  if (code === 'MK426') return 'past';
  if (code === 'MK404') return 'not_found';
  if (code === 'MK400' || code === 'MK422' || code === '23514' || code === '22007' || code === '22008' || code === '23505')
    return 'invalid';
  if (code === 'server_unreachable' || /fetch|network/i.test(message)) return 'network';
  return 'unknown';
}

export const TASK_ERROR_TEXT: Record<TaskErrorKind, string> = {
  conflict: 'המשימה השתנתה בחלון או במכשיר אחר. כדי לא לדרוס את השינוי, אפשר לטעון את הגרסה העדכנית.',
  order: 'התאריך החדש מוקדם מדי: הוא לפני הפעם הקודמת של המשימה הזאת, או באותו יום. יש לבחור תאריך מאוחר יותר.',
  past: PAST_DATE_TEXT,
  not_found: 'המשימה לא נמצאה. ייתכן שנמחקה.',
  invalid: 'חלק מהפרטים לא תקינים. כדאי לבדוק ולנסות שוב.',
  network: 'השינוי עוד לא נשמר. אפשר לנסות שוב בעוד כמה שניות.',
  unknown: 'לא הצלחנו לשמור. השינוי לא נשמר; אפשר לנסות שוב.',
};
