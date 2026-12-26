// Recurring tasks (FR02): the rule sent to the server, its description in Hebrew, and the same calculation of days
// as in the database (private.rule_days), for the preview on the task screen.
import { z } from 'zod';
import { dayNumber } from './dates';
import type { TaskForm } from './tasks';
import { addDays, isValidDay } from './zoned';

export const FREQUENCIES = [
  { id: 'daily', label: 'כל יום', one: 'יום', two: 'יומיים', many: 'ימים' },
  { id: 'weekly', label: 'כל שבוע', one: 'שבוע', two: 'שבועיים', many: 'שבועות' },
  { id: 'monthly', label: 'כל חודש', one: 'חודש', two: 'חודשיים', many: 'חודשים' },
] as const;
export type Frequency = (typeof FREQUENCIES)[number]['id'];

/** 0 = Sunday, as in PostgreSQL. */
export const WEEKDAYS = [
  { id: 0, short: 'א׳', long: 'ראשון' },
  { id: 1, short: 'ב׳', long: 'שני' },
  { id: 2, short: 'ג׳', long: 'שלישי' },
  { id: 3, short: 'ד׳', long: 'רביעי' },
  { id: 4, short: 'ה׳', long: 'חמישי' },
  { id: 5, short: 'ו׳', long: 'שישי' },
  { id: 6, short: 'ש׳', long: 'שבת' },
] as const;

export const END_KINDS = [
  { id: 'none', label: 'ללא סיום' },
  { id: 'until', label: 'עד תאריך' },
  { id: 'count', label: 'אחרי מספר פעמים' },
] as const;
export type EndKind = (typeof END_KINDS)[number]['id'];

/** What the task screen edits. frequency null = does not repeat. */
export type RecurrenceForm = {
  frequency: Frequency | null;
  interval: number | null;
  weekdays: number[];
  endKind: EndKind;
  until: string;
  count: number | null;
};
export const noRecurrence: RecurrenceForm = { frequency: null, interval: 1, weekdays: [], endKind: 'none', until: '', count: null };
export type RecurrenceErrors = Partial<Record<keyof RecurrenceForm, string>>;

const intervalSchema = z.number({ error: 'יש להזין מספר' }).int('יש להזין מספר שלם').min(1, 'המספר הקטן ביותר הוא 1').max(99, 'המספר הגדול ביותר הוא 99');
const countSchema = z.number({ error: 'יש להזין מספר פעמים' }).int('יש להזין מספר שלם').min(1, 'לפחות פעם אחת').max(500, 'עד 500 פעמים');

export function recurrenceErrors(form: RecurrenceForm, start: string): RecurrenceErrors {
  const errors: RecurrenceErrors = {};
  if (!form.frequency) return errors;
  const interval = intervalSchema.safeParse(form.interval);
  if (!interval.success) errors.interval = interval.error.issues[0]?.message ?? '';
  if (form.frequency === 'weekly' && !form.weekdays.length) errors.weekdays = 'יש לבחור לפחות יום אחד';
  if (form.endKind === 'until' && (!isValidDay(form.until) || form.until < start)) errors.until = 'יש לבחור תאריך סיום אחרי ההתחלה';
  if (form.endKind === 'count') {
    const count = countSchema.safeParse(form.count);
    if (!count.success) errors.count = count.error.issues[0]?.message ?? '';
  }
  return errors;
}

export const ruleSchema = z.strictObject({
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  interval: intervalSchema,
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).nullable(),
  start: z.iso.date(),
  until: z.iso.date().nullable(),
  count: countSchema.nullable(),
});
/** The rule as the server takes it. */
export type RecurrenceRule = z.infer<typeof ruleSchema>;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
export const templateSchema = z.strictObject({
  title: z.string().max(200),
  description: z.string().max(5000).nullable(),
  category_id: z.uuid().nullable(),
  urgency: z.number().int().min(1).max(3).nullable(),
  duration_minutes: z.number().int().min(1).max(10080).nullable(),
  time,
  due_offset: z.number().int().min(-3660).max(3660).nullable(),
  due_time: time,
  status: z.enum(['not_started', 'in_progress', 'completed']),
  subtasks: z.array(z.string().max(200)).max(50),
});
export type RecurrenceTemplate = z.infer<typeof templateSchema>;

/** The fields every occurrence gets. "Must be done by" keeps its distance from the day itself. */
export function formToTemplate(form: TaskForm, subtasks: string[] = []): RecurrenceTemplate {
  return {
    title: form.title.trim(),
    description: form.description.trim() || null,
    category_id: form.categoryId || null,
    urgency: form.urgency,
    duration_minutes: form.durationMinutes,
    time: form.scheduledTime || null,
    due_offset: form.dueDate ? dayNumber(form.dueDate) - dayNumber(form.scheduledDate) : null,
    due_time: form.dueTime || null,
    status: form.status,
    subtasks,
  };
}

/** The series of an occurrence, as public.task_recurrence returns it. `count` = how many are left, this one included. */
export type RecurrenceInfo = {
  frequency: Frequency;
  interval: number;
  weekdays: number[] | null;
  month_day: number | null;
  until: string | null;
  count: number | null;
  version: number;
  active: boolean;
};

export function infoToForm(info: RecurrenceInfo): RecurrenceForm {
  return {
    frequency: info.frequency,
    interval: info.interval,
    weekdays: info.weekdays ?? [],
    endKind: info.count ? 'count' : info.until ? 'until' : 'none',
    until: info.until ?? '',
    count: info.count,
  };
}

/** Call only when recurrenceErrors() is empty and the start is a valid day. */
export function formToRule(form: RecurrenceForm, start: string): RecurrenceRule | null {
  if (!form.frequency) return null;
  return {
    frequency: form.frequency,
    interval: form.interval ?? 1,
    weekdays: form.frequency === 'weekly' ? [...form.weekdays].sort((a, b) => a - b) : null,
    start,
    until: form.endKind === 'until' ? form.until : null,
    count: form.endKind === 'count' ? form.count : null,
  };
}

/** The same series, whatever the start. */
export function sameRecurrence(a: RecurrenceForm, b: RecurrenceForm): boolean {
  return JSON.stringify(formToRule(a, '')) === JSON.stringify(formToRule(b, ''));
}

/** A weekly task on one weekday follows its date: moving it from Monday to Wednesday makes it a Wednesday task. */
export function followDay(form: RecurrenceForm, from: string, to: string): RecurrenceForm {
  if (form.frequency !== 'weekly' || !isValidDay(to)) return form;
  const follows = isValidDay(from) && form.weekdays.length === 1 && form.weekdays[0] === dayOfWeek(from);
  return follows ? { ...form, weekdays: [dayOfWeek(to)] } : form;
}

/** 0 = Sunday. */
export function dayOfWeek(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** The first `n` days of a series. A month without the 31st uses its last day. */
export function firstDays(rule: RecurrenceRule, n: number, monthDay = Number(rule.start.slice(8))): string[] {
  const out: string[] = [];
  const [year, month] = rule.start.split('-').map(Number) as [number, number, number];
  const sunday = addDays(rule.start, -dayOfWeek(rule.start));
  for (let k = 0; ; k++) {
    let days: string[];
    if (rule.frequency === 'daily') days = [addDays(rule.start, k * rule.interval)];
    else if (rule.frequency === 'weekly') days = (rule.weekdays ?? []).map((d) => addDays(sunday, 7 * rule.interval * k + d));
    else {
      const m = month - 1 + k * rule.interval;
      const last = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
      days = [new Date(Date.UTC(year, m, Math.min(monthDay, last))).toISOString().slice(0, 10)];
    }
    if (!days.length) return out;
    for (const day of days) {
      if (day < rule.start) continue;
      if (out.length >= Math.min(n, rule.count ?? n) || (rule.until && day > rule.until)) return out;
      out.push(day);
    }
  }
}

export function formatDay(day: string): string {
  const [y, m, d] = day.split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
}

/** For example "כל שבועיים, בימים ראשון ושלישי" or "כל חודש ב-31, 10 פעמים". */
export function describeRule(rule: RecurrenceRule, monthDay = Number(rule.start.slice(8))): string {
  const f = FREQUENCIES.find((x) => x.id === rule.frequency) ?? FREQUENCIES[0];
  let text = rule.interval === 1 ? `כל ${f.one}` : rule.interval === 2 ? `כל ${f.two}` : `כל ${rule.interval} ${f.many}`;
  if (rule.frequency === 'weekly') {
    const days = (rule.weekdays ?? []).map((d) => WEEKDAYS[d]?.long ?? '');
    text += days.length === 1 ? `, ביום ${days[0]}` : `, בימים ${days.slice(0, -1).join(', ')} ו${days.at(-1)}`;
  }
  if (rule.frequency === 'monthly') text += ` ב-${monthDay}`;
  if (rule.until) text += `, עד ${formatDay(rule.until)}`;
  if (rule.count) text += rule.count === 1 ? ', פעם אחת' : `, ${rule.count} פעמים`;
  return text;
}
