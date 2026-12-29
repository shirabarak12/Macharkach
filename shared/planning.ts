// Planning a day (FR07). The AI, or the fixed order below, only chooses and explains.
// These rules decide what fits: nothing lands on an event, outside the available hours or in the past.
import { z } from 'zod';
import { DEFAULT_TASK_MINUTES, freeWindows, type AvailabilityRow, type CalendarItem } from './calendar';
import { dayNumber } from './dates';
import { dayOfWeek, formatDay } from './recurrence';
import type { TaskRow } from './tasks';
import { addDays, isValidTime, utcToZoned } from './zoned';

export type PlannableTask = TaskRow & { postponed_count?: number };
type Clock = { today: string; tz: string };

// ---- What matters most: due date 40%, urgency 30%, postponements 15% (architecture §10). Shared tasks join in stage 8. ----
export const whenDay = (t: TaskRow, tz: string) => t.scheduled_date ?? (t.scheduled_start ? utcToZoned(t.scheduled_start, tz).day : null);
export const dueDay = (t: TaskRow, tz: string) => t.due_date ?? (t.due_at ? utcToZoned(t.due_at, tz).day : null);

/** A task that was postponed this many times gets an offer to break it into steps. */
export const MANY_POSTPONEMENTS = 2;

export function priority(t: PlannableTask, { today, tz }: Clock): { score: number; reason: string } {
  const due = dueDay(t, tz);
  const days = due ? dayNumber(due) - dayNumber(today) : null;
  const times = t.postponed_count ?? 0;
  const dueScore = days === null ? 0 : days <= 0 ? 1 : days === 1 ? 0.8 : days <= 3 ? 0.5 : days <= 7 ? 0.3 : 0.1;
  const urgency = { 3: 1, 2: 0.5, 1: 0.1 }[t.urgency ?? 0] ?? 0.3;
  const when = whenDay(t, tz);
  const reasons = [
    days !== null && days <= 7 && (days < 0 ? 'המועד האחרון עבר' : days === 0 ? 'חייבת להסתיים היום' : days === 1 ? 'חייבת להסתיים מחר' : `חייבת להסתיים עד ${formatDay(due ?? '')}`),
    t.urgency === 3 && 'דחיפות גבוהה',
    times >= MANY_POSTPONEMENTS && `נדחתה כבר ${times === 2 ? 'פעמיים' : `${times} פעמים`}`,
    when !== null && (when === today ? 'מתוכננת להיום' : when < today && 'נשארה מיום קודם'),
  ].filter((r): r is string => Boolean(r));
  return { score: dueScore * 0.4 + urgency * 0.3 + Math.min(times / 3, 1) * 0.15, reason: reasons.slice(0, 2).join(', ') };
}

/** Up to three open tasks with a real reason. Fewer is fine: nothing is made up. Another area of life gets a small advantage. */
export function topTasks<T extends PlannableTask>(tasks: T[], clock: Clock): Array<{ task: T; reason: string }> {
  const left = tasks.flatMap((task) => {
    const when = whenDay(task, clock.tz);
    const due = dueDay(task, clock.tz);
    const p = priority(task, clock);
    const later = when !== null && when > clock.today && !(due !== null && due <= addDays(clock.today, 1));
    return p.reason && !later && task.status !== 'completed' ? [{ task, ...p }] : [];
  });
  const top: typeof left = [];
  while (top.length < 3 && left.length) {
    const value = (x: (typeof left)[number]) => x.score + (top.some((y) => y.task.category_id === x.task.category_id) ? 0 : 0.05);
    left.sort((a, b) => value(b) - value(a));
    top.push(...left.splice(0, 1));
  }
  return top.map(({ task, reason }) => ({ task, reason }));
}

// ---- Free time ----
export type Window = { start: string; end: string };
const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const toTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** The available hours of a day. `chosen` is used only when none were set for that weekday; breaks count in both cases. */
export function dayWindows(rows: AvailabilityRow[], day: string, chosen: Window | null): Window[] {
  const weekday = dayOfWeek(day);
  const own = freeWindows(rows, weekday);
  if (own.length || !chosen) return own;
  return freeWindows([...rows.filter((r) => r.kind !== 'available'), { weekday, kind: 'available', ...chosen }], weekday);
}

type Slot = { from: number; to: number };
/** The part of an item that is on the day, in minutes since midnight. Whole-day events do not take up hours. */
function busyOn(day: string, items: CalendarItem[]): Array<Slot & { title: string }> {
  return items.flatMap((i) => {
    if (i.allDay || i.done || i.free || i.end <= `${day}T00:00` || i.start >= `${addDays(day, 1)}T00:00`) return [];
    return [{
      title: i.title,
      from: i.start < `${day}T00:00` ? 0 : toMinutes(i.start.slice(11)),
      to: i.end >= `${addDays(day, 1)}T00:00` ? 1440 : toMinutes(i.end.slice(11)),
    }];
  });
}

/** `now`: "2027-01-05T09:10". Today starts at the next quarter of an hour. */
export function freeSlots(day: string, windows: Window[], items: CalendarItem[], now: string): Slot[] {
  const earliest = now.slice(0, 10) < day ? 0 : now.slice(0, 10) > day ? 1440 : Math.ceil(toMinutes(now.slice(11)) / 15) * 15;
  let free = windows.map((w): Slot => ({ from: Math.max(toMinutes(w.start), earliest), to: toMinutes(w.end) }));
  for (const b of busyOn(day, items)) {
    free = free.flatMap((s) => (b.from < s.to && s.from < b.to ? [{ from: s.from, to: b.from }, { from: b.to, to: s.to }] : [s]));
  }
  return free.filter((s) => s.to - s.from >= 5).sort((a, b) => a.from - b.from);
}
export const slotText = (s: Slot): Window => ({ start: toTime(s.from), end: toTime(s.to) });
const total = (slots: Slot[]) => slots.reduce((sum, s) => sum + s.to - s.from, 0);

/** Takes a place out of the free time: the wanted hour when it is free, otherwise the first place that is long enough. */
export function takeSlot(slots: Slot[], minutes: number, wanted: string | null): string | null {
  const at = wanted && isValidTime(wanted) ? toMinutes(wanted) : null;
  let i = at === null ? -1 : slots.findIndex((s) => s.from <= at && at + minutes <= s.to);
  const exact = i >= 0;
  if (!exact) i = slots.findIndex((s) => s.to - s.from >= minutes);
  const slot = slots[i];
  if (!slot) return null;
  const from = exact && at !== null ? at : slot.from;
  slots.splice(i, 1, { from: slot.from, to: from }, { from: from + minutes, to: slot.to });
  return toTime(from);
}

// ---- How full the day should be ----
export type DayFeeling = { mood: number | null; load: number | null };
/** A loaded or a hard day gets fewer tasks and more air. It never says anything about the person. */
export function dayLimits(freeMinutes: number, { mood, load }: DayFeeling): { tasks: number; minutes: number } {
  const steps = [
    { tasks: 8, share: 0.8 },
    { tasks: 6, share: 0.7 },
    { tasks: 4, share: 0.5 },
    { tasks: 3, share: 0.35 },
    { tasks: 2, share: 0.25 },
  ];
  const level = (load === null ? 1 : load <= 2 ? 0 : load - 2) + (mood !== null && mood <= 2 ? 1 : 0);
  const { tasks, share } = steps[Math.min(level, 4)] ?? { tasks: 2, share: 0.25 };
  return { tasks, minutes: Math.floor(freeMinutes * share) };
}

// ---- The proposal ----
/** What the AI must return. `ref` is the task's number in the list it got. */
export const planOutputSchema = z.object({
  plan: z.array(z.object({ ref: z.number(), minutes: z.number(), start: z.string().nullish(), reason: z.string() })),
  note: z.string().nullish(),
});
export type PlanOutput = z.infer<typeof planOutputSchema>;

export type PlanItem = { taskId: string; version: number; start: string; minutes: number; estimated: boolean; reason: string };
export type PlanPayload = {
  /** Chosen by the user when no available hours were set for the day. */
  window: Window | null;
  byAi: boolean;
  note: string | null;
  /** Minutes of tasks that belong to this day, against the free ones. Set only when they do not fit. */
  overload: { needed: number; free: number } | null;
  feeling: DayFeeling;
  items: PlanItem[];
  left: Array<{ taskId: string; reason: string }>;
};
export type Plan = { id: string; origin: 'asked' | 'morning'; target_day: string; state: 'open' | 'approved' | 'rejected'; expired: boolean; payload: PlanPayload };

/** Open tasks that a plan for `day` may use: planned for it, left from earlier, or without a day. Those with an hour that day stay in place. */
export function planCandidates<T extends PlannableTask>(tasks: T[], day: string, now: string, tz: string): T[] {
  const clock = { today: day, tz };
  return tasks
    .filter((t) => {
      if (t.status === 'completed') return false;
      const when = whenDay(t, tz);
      if (when === null || when < day) return true;
      if (when > day) return false;
      if (!t.scheduled_start) return true;
      const end = utcToZoned(t.scheduled_end ?? new Date(Date.parse(t.scheduled_start) + DEFAULT_TASK_MINUTES * 60_000).toISOString(), tz);
      return `${end.day}T${end.time}` <= now; // its hour passed and it is still open
    })
    .sort((a, b) => priority(b, clock).score - priority(a, clock).score)
    .slice(0, 40);
}

const mustToday = (t: TaskRow, day: string, tz: string) => (dueDay(t, tz) ?? '9999') <= day;
const forDay = (t: TaskRow, day: string, tz: string) => whenDay(t, tz) === day || mustToday(t, day, tz);

type Choice = PlanOutput['plan'][number];
/** The order used without AI. */
export const ruleChoices = (candidates: PlannableTask[], day: string, tz: string): Choice[] =>
  candidates.map((t, ref) => ({ ref, minutes: t.duration_minutes ?? DEFAULT_TASK_MINUTES, start: null, reason: priority(t, { today: day, tz }).reason || 'מחכה בלי תאריך' }));

type BuildInput = {
  candidates: PlannableTask[];
  choices: Choice[];
  slots: Slot[];
  feeling: DayFeeling;
  day: string;
  tz: string;
};
/** Puts the chosen tasks into free time only. An unknown or repeated `ref` is dropped. */
export function buildPlan({ candidates, choices, slots, feeling, day, tz }: BuildInput): Pick<PlanPayload, 'items' | 'left' | 'overload'> {
  const free = slots.map((s) => ({ ...s }));
  const limit = dayLimits(total(free), feeling);
  const belongs = candidates.filter((t) => forDay(t, day, tz));
  const needed = belongs.reduce((sum, t) => sum + (t.duration_minutes ?? DEFAULT_TASK_MINUTES), 0);
  const seen = new Set<number>();
  const valid = choices.flatMap((c) => {
    const task = candidates[c.ref];
    if (!task || seen.has(c.ref)) return [];
    seen.add(c.ref);
    // The length the user wrote wins over an estimate.
    const minutes = task.duration_minutes ?? Math.min(Math.max(Math.round(c.minutes / 5) * 5 || DEFAULT_TASK_MINUTES, 5), 480);
    return [{ task, minutes, start: c.start ?? null, reason: c.reason.trim().slice(0, 200) || priority(task, { today: day, tz }).reason }];
  });
  // What must be done by this day gets its place first.
  valid.sort((a, b) => Number(mustToday(b.task, day, tz)) - Number(mustToday(a.task, day, tz)));

  const items: PlanItem[] = [];
  const left: PlanPayload['left'] = [];
  let used = 0;
  for (const { task, minutes, start, reason } of valid) {
    const full = items.length >= limit.tasks || (items.length > 0 && used + minutes > limit.minutes);
    const at = full ? null : takeSlot(free, minutes, start);
    if (at === null) {
      if (forDay(task, day, tz)) left.push({ taskId: task.id, reason: full ? 'כדי להשאיר קצת אוויר ביום' : 'לא נשאר זמן פנוי ארוך מספיק' });
      continue;
    }
    used += minutes;
    items.push({ taskId: task.id, version: task.version, start: at, minutes, estimated: task.duration_minutes === null, reason });
  }
  for (const t of belongs) {
    if (!items.some((i) => i.taskId === t.id) && !left.some((l) => l.taskId === t.id)) left.push({ taskId: t.id, reason: 'לא נכנסה להצעה הזאת' });
  }
  items.sort((a, b) => a.start.localeCompare(b.start));
  return { items, left, overload: needed > total(slots) ? { needed, free: total(slots) } : null };
}

// ---- The same check on the screen and again on the server, right before saving ----
export type ChosenItem = { taskId: string; version: number; start: string; minutes: number };
type CheckInput = { day: string; items: ChosenItem[]; tasks: PlannableTask[]; calendar: CalendarItem[]; windows: Window[]; now: string };

/** Why a chosen item cannot be saved as it is, by task. Nothing = all is well. */
export function planProblems({ day, items, tasks, calendar, windows, now }: CheckInput): Record<string, string> {
  const problems: Record<string, string> = {};
  const chosen = new Set(items.map((i) => `task:${i.taskId}`));
  // The chosen tasks move, so where they are now does not count.
  const busy = busyOn(day, calendar.filter((i) => !chosen.has(i.key)));
  const slots = items.map((i) => ({ id: i.taskId, from: isValidTime(i.start) ? toMinutes(i.start) : NaN, minutes: i.minutes }));
  for (const [n, i] of items.entries()) {
    const task = tasks.find((t) => t.id === i.taskId);
    const s = slots[n];
    if (!task || !s) problems[i.taskId] = 'המשימה נמחקה בינתיים.';
    else if (task.status === 'completed') problems[i.taskId] = 'המשימה כבר הושלמה.';
    else if (Number.isNaN(s.from)) problems[i.taskId] = 'יש לבחור שעה.';
    else if (!Number.isInteger(i.minutes) || i.minutes < 1 || s.from + i.minutes > 1440) problems[i.taskId] = 'משך הזמן לא מתאים לשעה הזאת.';
    else if (`${day}T${i.start}` < now) problems[i.taskId] = 'השעה הזאת כבר עברה.';
    else {
      const hits = <T extends Slot>(b: T) => b.from < s.from + s.minutes && s.from < b.to;
      const other = busy.find(hits);
      const pair = slots.find((x, k) => k < n && hits({ from: x.from, to: x.from + x.minutes }));
      if (other) problems[i.taskId] = `באותה שעה יש: ${other.title}.`;
      else if (pair) problems[i.taskId] = `באותה שעה יש: ${tasks.find((t) => t.id === pair.id)?.title ?? 'משימה אחרת'}.`;
      else if (!windows.some((w) => toMinutes(w.start) <= s.from && s.from + s.minutes <= toMinutes(w.end))) problems[i.taskId] = 'זה מחוץ לשעות הזמינות.';
    }
  }
  return problems;
}

/** "שעתיים", "שעה ו-30 דקות", "45 דקות" */
export function durationText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hoursText = h === 0 ? '' : h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`;
  const minutesText = m === 0 ? '' : m === 1 ? 'דקה' : `${m} דקות`;
  if (!hoursText) return minutesText || '0 דקות';
  return minutesText ? `${hoursText} ו${m === 1 ? '' : '-'}${minutesText}` : hoursText;
}

// ---- Breaking a task into small steps ----
export const stepsOutputSchema = z.object({ steps: z.array(z.string()), minutes: z.number().nullish() });
export type Steps = { steps: string[]; minutes: number | null };
export function checkSteps(o: z.infer<typeof stepsOutputSchema>, existing: string[] = []): Steps {
  const steps = [...new Set(o.steps.map((s) => s.trim().slice(0, 200).trim()))].filter((s) => s && !existing.includes(s)).slice(0, 8);
  const minutes = o.minutes ? Math.round(o.minutes / 5) * 5 : 0;
  return { steps, minutes: minutes >= 5 && minutes <= 1440 ? minutes : null };
}

// ---- What went wrong, in words ----
const errorCode = (error: unknown) => (typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '');

const STEPS_ERROR_TEXT: Record<string, string> = {
  ai_off: 'ה-AI כבוי. אפשר להפעיל אותו בהגדרות, או להוסיף צעדים לבד במסך המשימה.',
  ai_not_connected: 'ההצעות של ה-AI עוד לא זמינות. בינתיים אפשר להוסיף צעדים לבד במסך המשימה.',
  ai_budget: 'השימוש החודשי ב-AI הסתיים. הוא יתחדש בתחילת החודש הבא, ובינתיים אפשר להוסיף צעדים לבד.',
  ai_busy: 'יש כרגע הרבה בקשות ל-AI. אפשר לנסות שוב מאוחר יותר, או להוסיף צעדים לבד.',
};
export const stepsErrorText = (error: unknown) => STEPS_ERROR_TEXT[errorCode(error)] ?? 'הפעם לא התקבלה הצעה. אפשר לנסות שוב, או להוסיף צעדים לבד.';

const PLAN_ERROR_TEXT: Record<string, string> = {
  plan_old: 'ההצעה כבר לא עדכנית. עוד לא נשמר כלום, ואפשר לבקש הצעה חדשה.',
  plan_changed: 'משהו השתנה מאז ההצעה. עוד לא נשמר כלום. כדאי להסתכל שוב על הרשימה ואז לאשר.',
  MK409: 'משהו השתנה מאז ההצעה. עוד לא נשמר כלום. כדאי להסתכל שוב על הרשימה ואז לאשר.',
  MK404: 'משהו השתנה מאז ההצעה. עוד לא נשמר כלום. כדאי להסתכל שוב על הרשימה ואז לאשר.',
  no_hours: 'קודם צריך לבחור שעות ליום הזה.',
};
export const planErrorText = (error: unknown) => PLAN_ERROR_TEXT[errorCode(error)] ?? 'לא הצלחנו לשמור. עוד לא השתנה כלום, ואפשר לנסות שוב.';
