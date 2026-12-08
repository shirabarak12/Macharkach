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

export const CATEGORY_COLORS = [
  { id: 'pistachio', label: 'ירוק' },
  { id: 'lavender', label: 'סגול' },
  { id: 'butter', label: 'צהוב' },
  { id: 'pink', label: 'ורוד' },
  { id: 'blue', label: 'תכלת' },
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
    importance: level,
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
    if (v.dueTime && !v.dueDate) ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'יש לבחור תאריך לשעת היעד' });
    if (v.scheduledDate && !v.scheduledTime)
      ctx.addIssue({ code: 'custom', path: ['scheduledTime'], message: 'יש לבחור שעה לביצוע' });
    if (v.scheduledTime && !v.scheduledDate)
      ctx.addIssue({ code: 'custom', path: ['scheduledDate'], message: 'יש לבחור תאריך לביצוע' });
  });

export type TaskForm = z.infer<typeof taskFormSchema>;

export const emptyTaskForm: TaskForm = {
  title: '',
  description: '',
  categoryId: null,
  status: 'not_started',
  urgency: null,
  importance: null,
  dueDate: '',
  dueTime: '',
  scheduledDate: '',
  scheduledTime: '',
  durationMinutes: null,
};

/** The editable fields sent to task_save. */
export type TaskFields = {
  title: string;
  description: string | null;
  category_id: string | null;
  status: TaskStatus;
  urgency: number | null;
  importance: number | null;
  due_date: string | null;
  due_at: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  duration_minutes: number | null;
  timezone: string;
  /** Set on create only (subtasks). */
  parent_id?: string | null;
};

/** The fields copied to every occurrence of a recurring task. */
export type RecurrenceTemplate = {
  title: string;
  description: string | null;
  category_id: string | null;
  urgency: number | null;
  importance: number | null;
  duration_minutes: number | null;
  due_time: string | null;
};

export function formToTemplate(form: TaskForm): RecurrenceTemplate {
  return {
    title: form.title.trim(),
    description: form.description.trim() || null,
    category_id: form.categoryId || null,
    urgency: form.urgency,
    importance: form.importance,
    duration_minutes: form.durationMinutes,
    due_time: form.dueTime || null,
  };
}

export type TaskRow = {
  id: string;
  title: string;
  description: string | null;
  category_id: string | null;
  status: TaskStatus | string;
  urgency: number | null;
  importance: number | null;
  due_date: string | null;
  due_at: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  duration_minutes: number | null;
  timezone: string | null;
  deleted_at: string | null;
  completed_at: string | null;
  created_at: string;
  version: number;
  parent_id?: string | null;
  recurrence_id?: string | null;
  occurrence_key?: string | null;
};

/** Form -> fields. Due date and scheduled time are independent (FR02). */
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
    importance: form.importance,
    due_date: form.dueDate && !form.dueTime ? form.dueDate : null,
    due_at: dueAt,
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
    importance: lvl(t.importance),
    dueDate: due ? due.day : (t.due_date ?? ''),
    dueTime: due ? due.time : '',
    scheduledDate: sched?.day ?? '',
    scheduledTime: sched?.time ?? '',
    durationMinutes: t.duration_minutes,
  };
}

/** Short Hebrew label for a task's dates in lists, e.g. "יעד: 20.12" / "ביצוע: היום 09:00". */
export function taskDateLabel(t: TaskRow, timeZone: string, today: string): string[] {
  const fmtDay = (day: string) => {
    if (day === today) return 'היום';
    const [, m, d] = day.split('-');
    return `${Number(d)}.${Number(m)}`;
  };
  const labels: string[] = [];
  if (t.scheduled_start) {
    const z = utcToZoned(t.scheduled_start, timeZone);
    labels.push(`ביצוע: ${fmtDay(z.day)} ${z.time}`);
  }
  if (t.due_at) {
    const z = utcToZoned(t.due_at, timeZone);
    labels.push(`יעד: ${fmtDay(z.day)} ${z.time}`);
  } else if (t.due_date) {
    labels.push(`יעד: ${fmtDay(t.due_date)}`);
  }
  return labels;
}

export function isOverdue(t: TaskRow, today: string, now: Date): boolean {
  if (t.status === 'completed') return false;
  if (t.due_at) return Date.parse(t.due_at) < now.getTime();
  return Boolean(t.due_date && t.due_date < today);
}

/** Maps RPC errors to Hebrew messages. Conflicts are reported, never silently overwritten. */
export type TaskErrorKind = 'conflict' | 'not_found' | 'invalid' | 'cycle' | 'has_dependents' | 'network' | 'unknown';

export function classifyTaskError(error: unknown): TaskErrorKind {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  const message = typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : '';
  if (code === 'MK409') return 'conflict';
  if (code === 'MK423') return 'cycle';
  if (code === 'MK428') return 'has_dependents';
  if (code === 'MK404') return 'not_found';
  if (code === 'MK400' || code === 'MK422' || code === '23514' || code === '22007' || code === '22008' || code === '23505')
    return 'invalid';
  if (/fetch|network/i.test(message)) return 'network';
  return 'unknown';
}

export const TASK_ERROR_TEXT: Record<TaskErrorKind, string> = {
  conflict: 'המשימה השתנתה בחלון או במכשיר אחר. כדי לא לדרוס את השינוי, אפשר לטעון את הגרסה העדכנית.',
  not_found: 'המשימה לא נמצאה. ייתכן שנמחקה.',
  invalid: 'חלק מהפרטים לא תקינים. כדאי לבדוק ולנסות שוב.',
  cycle: 'אי אפשר להוסיף את התלות הזאת: היא יוצרת מעגל, כי המשימה שנבחרה כבר ממתינה (ישירות או דרך משימות אחרות) למשימה הזאת.',
  has_dependents: 'יש משימות שממתינות למשימה הזאת. כדי למחוק אותה צריך קודם לאשר הסרה של התלות.',
  network: 'אין חיבור לשרת. השינוי לא נשמר; אפשר לנסות שוב.',
  unknown: 'לא הצלחנו לשמור. השינוי לא נשמר; אפשר לנסות שוב.',
};
