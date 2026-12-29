// The calendar (FR05). Items are placed by the user's own clock ("2027-01-05T09:00"), so the change to summer time
// never moves them; only saving turns that clock back into an exact moment.
import { z } from 'zod';
import { type TaskForm, type TaskRow } from './tasks';
import { dayOfWeek } from './recurrence';
import { addDays, isValidDay, isValidTime, utcToZoned, zonedToUtcIso } from './zoned';

/** PRD FR07: a task without a duration counts as half an hour. */
export const DEFAULT_TASK_MINUTES = 30;

export type EventRow = {
  id: string;
  title: string;
  description: string | null;
  category_id: string | null;
  start_date: string | null;
  end_date: string | null;
  starts_at: string | null;
  ends_at: string | null;
  timezone: string;
  /** When it was marked as one that took place. */
  completed_at: string | null;
  version: number;
};
/** A later time of a recurring task, which is not a task of its own yet. */
export type PlannedRow = {
  rule_id: string;
  task_id: string | null;
  day: string;
  start_time: string | null;
  duration_minutes: number | null;
  title: string;
  category_id: string | null;
};
/** An event from Google Calendar: shown and counted, never changed. */
export type GoogleEventRow = Pick<EventRow, 'id' | 'title' | 'start_date' | 'end_date' | 'starts_at' | 'ends_at'> & {
  /** Marked in Google as time that is not taken. */
  free: boolean;
};
export type CalendarData<T extends TaskRow = TaskRow> = { events: EventRow[]; tasks: T[]; planned: PlannedRow[]; google?: GoogleEventRow[] };

/** start and end: "2027-01-05" for whole days (the end is the day after), "2027-01-05T09:00" for hours. */
export type CalendarItem = {
  key: string;
  kind: 'event' | 'task' | 'planned' | 'google';
  title: string;
  categoryId: string | null;
  done: boolean;
  /** Shown, but the time stays free. */
  free?: boolean;
  allDay: boolean;
  start: string;
  end: string;
};

// ---- The user's clock ----
const wall = (iso: string, tz: string) => {
  const z = utcToZoned(iso, tz);
  return `${z.day}T${z.time}`;
};
/** Adds minutes on the clock: "23:30" + 60 = the next day at "00:30". */
export function addMinutes(at: string, minutes: number): string {
  return new Date(Date.parse(`${at}:00Z`) + minutes * 60_000).toISOString().slice(0, 16);
}
export const minutesBetween = (from: string, to: string) => (Date.parse(`${to}:00Z`) - Date.parse(`${from}:00Z`)) / 60_000;
const later = (start: string, end: string) => (end > start ? end : addMinutes(start, DEFAULT_TASK_MINUTES));

type Times = Pick<EventRow, 'start_date' | 'end_date' | 'starts_at' | 'ends_at'>;
function eventTimes(e: Times, tz: string): Pick<CalendarItem, 'allDay' | 'start' | 'end'> {
  if (e.starts_at && e.ends_at) {
    const start = wall(e.starts_at, tz);
    return { allDay: false, start, end: later(start, wall(e.ends_at, tz)) };
  }
  return { allDay: true, start: e.start_date ?? '', end: addDays(e.end_date ?? '', 1) };
}
export const eventItem = (e: EventRow, tz: string): CalendarItem => ({
  key: `event:${e.id}`, kind: 'event', title: e.title, categoryId: e.category_id, done: e.completed_at !== null, ...eventTimes(e, tz),
});
const googleItem = (e: GoogleEventRow, tz: string): CalendarItem => ({
  key: `google:${e.id}`, kind: 'google', title: e.title, categoryId: null, done: false, free: e.free, ...eventTimes(e, tz),
});

export function taskItem(t: TaskRow, tz: string): CalendarItem | null {
  const base = { key: `task:${t.id}`, kind: 'task' as const, title: t.title, categoryId: t.category_id, done: t.status === 'completed' };
  if (t.scheduled_start) {
    const start = wall(t.scheduled_start, tz);
    return { ...base, allDay: false, start, end: t.scheduled_end ? later(start, wall(t.scheduled_end, tz)) : addMinutes(start, DEFAULT_TASK_MINUTES) };
  }
  return t.scheduled_date ? { ...base, allDay: true, start: t.scheduled_date, end: addDays(t.scheduled_date, 1) } : null;
}

function plannedItem(p: PlannedRow): CalendarItem {
  const base = { key: `planned:${p.rule_id}:${p.day}`, kind: 'planned' as const, title: p.title, categoryId: p.category_id, done: false };
  if (!p.start_time) return { ...base, allDay: true, start: p.day, end: addDays(p.day, 1) };
  const start = `${p.day}T${p.start_time.slice(0, 5)}`;
  return { ...base, allDay: false, start, end: addMinutes(start, p.duration_minutes ?? DEFAULT_TASK_MINUTES) };
}

export function calendarItems(data: CalendarData, tz: string): CalendarItem[] {
  return [
    ...data.events.map((e) => eventItem(e, tz)),
    ...(data.google ?? []).map((e) => googleItem(e, tz)),
    ...data.tasks.flatMap((t) => taskItem(t, tz) ?? []),
    ...data.planned.map(plannedItem),
  ];
}

// ---- Available hours ----
export const AVAILABILITY_KINDS = [
  { id: 'available', label: 'זמינות' },
  { id: 'break', label: 'הפסקה' },
  { id: 'personal', label: 'זמן אישי' },
] as const;
export type AvailabilityKind = (typeof AVAILABILITY_KINDS)[number]['id'];
const clock = z.string().refine(isValidTime);
export const availabilitySchema = z
  .array(z.strictObject({ weekday: z.number().int().min(0).max(6), kind: z.enum(['available', 'break', 'personal']), start: clock, end: clock }).refine((r) => r.end > r.start))
  .max(100);
export type AvailabilityRow = z.infer<typeof availabilitySchema>[number];

/** The hours that are really free on a weekday: the available ones without breaks and personal time. */
export function freeWindows(rows: AvailabilityRow[], weekday: number): Array<{ start: string; end: string }> {
  const today = rows.filter((r) => r.weekday === weekday);
  let free = today.filter((r) => r.kind === 'available').map(({ start, end }) => ({ start, end }));
  for (const busy of today.filter((r) => r.kind !== 'available')) {
    free = free.flatMap((w) => [
      { start: w.start, end: busy.start < w.end ? busy.start : w.end },
      { start: busy.end > w.start ? busy.end : w.start, end: w.end },
    ]);
    // A break outside a window leaves the window twice; keep each part once.
    free = free.filter((w, i) => w.end > w.start && free.findIndex((x) => x.start === w.start && x.end === w.end) === i);
  }
  return free.sort((a, b) => a.start.localeCompare(b.start));
}

// ---- Warnings in words. They never block saving. ----
export function overlapping(item: CalendarItem, items: CalendarItem[]): CalendarItem[] {
  if (item.allDay || item.done || item.free) return [];
  return items.filter((x) => x.key !== item.key && !x.allDay && !x.done && !x.free && x.start < item.end && item.start < x.end);
}

export const hours = (i: Pick<CalendarItem, 'start' | 'end'>) => `${i.start.slice(11)}–${i.end.slice(11)}`;

function availabilityWarning(item: CalendarItem, rows: AvailabilityRow[]): string | null {
  if (item.allDay || item.done || !rows.some((r) => r.kind === 'available')) return null;
  for (let day = item.start.slice(0, 10); day <= item.end.slice(0, 10); day = addDays(day, 1)) {
    const from = item.start > `${day}T00:00` ? item.start.slice(11) : '00:00';
    const to = item.end < `${day}T24:00` ? item.end.slice(11) : '24:00';
    if (to <= from) continue;
    const weekday = dayOfWeek(day);
    const pause = rows.find((r) => r.weekday === weekday && r.kind !== 'available' && r.start < to && from < r.end);
    if (pause) return pause.kind === 'break' ? 'זה בזמן ההפסקה.' : 'זה בזמן האישי.';
    if (!freeWindows(rows, weekday).some((w) => w.start <= from && to <= w.end)) return 'זה מחוץ לשעות הזמינות.';
  }
  return null;
}

export function timeWarnings(item: CalendarItem, items: CalendarItem[], rows: AvailabilityRow[]): string[] {
  const same = overlapping(item, items);
  const hoursText = availabilityWarning(item, rows);
  return [...(same.length ? [`באותה שעה יש גם: ${same.map((x) => `${x.title} (${hours(x)})`).join(', ')}.`] : []), ...(hoursText ? [hoursText] : [])];
}

/** Each pair of items at the same time, once. */
export function conflicts(items: CalendarItem[]): Array<[CalendarItem, CalendarItem]> {
  const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start));
  return sorted.flatMap((a, i) => overlapping(a, sorted.slice(i + 1)).map((b): [CalendarItem, CalendarItem] => [a, b]));
}

/** The day an item is shown under: one that began earlier and still goes on belongs to today. */
export const shownDay = (i: CalendarItem, today: string) => (i.start.slice(0, 10) < today ? today : i.start.slice(0, 10));

/** What comes next (FR04), day by day: what is going on now or later, and the whole-day events. */
export function upcoming(items: CalendarItem[], now: string, limit: number): CalendarItem[] {
  const today = now.slice(0, 10);
  return items
    .filter((i) => !i.done && (i.allDay ? (i.kind === 'event' || i.kind === 'google') && i.end > today : i.end > now))
    .sort((a, b) => shownDay(a, today).localeCompare(shownDay(b, today)) || Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start))
    .slice(0, limit);
}

/** Events of today that are over, or were marked as ones that took place. */
export function pastToday(items: CalendarItem[], now: string): CalendarItem[] {
  const today = now.slice(0, 10);
  const isToday = (i: CalendarItem) => i.start.slice(0, 10) <= today && i.end > today;
  return items.filter((i) => i.kind === 'event' && isToday(i) && (i.done || (!i.allDay && i.end <= now))).sort((a, b) => a.start.localeCompare(b.start));
}

/** The first full hour from now, for a new event today. */
export const nextHour = (now: string) => addMinutes(`${now.slice(0, 13)}:00`, 60);

// ---- Moving ----
/** A task placed on another day or hour. "Must be done by" stays (FR02). */
export function moveTask(form: TaskForm, start: string, minutes?: number): TaskForm {
  return { ...form, scheduledDate: start.slice(0, 10), scheduledTime: start.slice(11, 16), durationMinutes: minutes ?? form.durationMinutes };
}

// ---- The event form ----
export const eventFormSchema = z
  .object({
    title: z.string().trim().min(1, 'יש להזין שם אירוע').max(200, 'השם ארוך מדי (עד 200 תווים)'),
    description: z.string().max(5000, 'התיאור ארוך מדי'),
    categoryId: z.string().nullable(),
    allDay: z.boolean(),
    startDate: z.string().refine(isValidDay, { message: 'יש לבחור תאריך' }),
    startTime: z.string(),
    endDate: z.string().refine(isValidDay, { message: 'יש לבחור תאריך' }),
    endTime: z.string(),
    happened: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const issue = (path: 'startTime' | 'endTime' | 'endDate', message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (!v.allDay && !isValidTime(v.startTime)) issue('startTime', 'יש לבחור שעה');
    if (!v.allDay && !isValidTime(v.endTime)) issue('endTime', 'יש לבחור שעה');
    if (v.endDate < v.startDate) issue('endDate', 'הסיום לפני ההתחלה');
    else if (!v.allDay && v.endDate === v.startDate && v.endTime && v.endTime <= v.startTime) issue('endTime', 'הסיום צריך להיות אחרי ההתחלה');
  });
export type EventForm = z.infer<typeof eventFormSchema>;
export type EventFields = Omit<EventRow, 'id' | 'version' | 'completed_at'> & { happened: boolean };

/** A new event: an hour long, or whole days when no hour was chosen. */
export function newEventForm(day: string, time: string | null): EventForm {
  const start = `${day}T${time ?? '09:00'}`;
  const end = addMinutes(start, 60);
  return { title: '', description: '', categoryId: null, allDay: false, startDate: day, startTime: start.slice(11), endDate: end.slice(0, 10), endTime: end.slice(11), happened: false };
}

export function eventToForm(e: EventRow, tz: string): EventForm {
  const i = eventItem(e, tz);
  const base = { title: e.title, description: e.description ?? '', categoryId: e.category_id, allDay: i.allDay, startDate: i.start.slice(0, 10), happened: i.done };
  if (i.allDay) return { ...base, endDate: addDays(i.end, -1), startTime: '09:00', endTime: '10:00' };
  return { ...base, endDate: i.end.slice(0, 10), startTime: i.start.slice(11), endTime: i.end.slice(11) };
}

export function eventFormToFields(f: EventForm, tz: string): EventFields {
  return {
    title: f.title.trim(),
    description: f.description.trim() || null,
    category_id: f.categoryId || null,
    start_date: f.allDay ? f.startDate : null,
    end_date: f.allDay ? f.endDate : null,
    starts_at: f.allDay ? null : zonedToUtcIso(f.startDate, f.startTime, tz),
    ends_at: f.allDay ? null : zonedToUtcIso(f.endDate, f.endTime, tz),
    timezone: tz,
    happened: f.happened,
  };
}

/** An event placed elsewhere in the calendar. Whole days: `end` is the day after. */
export function moveEvent(form: EventForm, to: { start: string; end: string; allDay: boolean }): EventForm {
  if (to.allDay) return { ...form, allDay: true, startDate: to.start.slice(0, 10), endDate: addDays(to.end.slice(0, 10), -1) };
  return { ...form, allDay: false, startDate: to.start.slice(0, 10), startTime: to.start.slice(11, 16), endDate: to.end.slice(0, 10), endTime: to.end.slice(11, 16) };
}
