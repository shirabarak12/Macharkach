import type { CalendarItem } from '@shared/calendar';
import { hours } from '@shared/calendar';
import { dayOfWeek } from '@shared/recurrence';
import { addDays } from '@shared/zoned';

export const VIEWS = [
  { id: 'day', label: 'יום', before: 'היום הקודם', after: 'היום הבא' },
  { id: 'week', label: 'שבוע', before: 'השבוע הקודם', after: 'השבוע הבא' },
  { id: 'month', label: 'חודש', before: 'החודש הקודם', after: 'החודש הבא' },
] as const;
export type View = (typeof VIEWS)[number]['id'];

const sunday = (day: string) => addDays(day, -dayOfWeek(day));

/** The days a view shows, both included. A month always shows six weeks. */
export function rangeOf(view: View, day: string): { from: string; to: string } {
  if (view === 'day') return { from: day, to: day };
  const from = sunday(view === 'week' ? day : `${day.slice(0, 8)}01`);
  return { from, to: addDays(from, view === 'week' ? 6 : 41) };
}

export function step(view: View, day: string, by: 1 | -1): string {
  if (view !== 'month') return addDays(day, view === 'day' ? by : 7 * by);
  const first = new Date(`${day.slice(0, 8)}01T00:00:00Z`);
  first.setUTCMonth(first.getUTCMonth() + by);
  return first.toISOString().slice(0, 10);
}

const format = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', ...options }).format(new Date(`${day}T00:00:00Z`));

export function periodTitle(view: View, day: string): string {
  if (view === 'day') return format(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (view === 'month') return format(day, { month: 'long', year: 'numeric' });
  const { from, to } = rangeOf('week', day);
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const start = sameMonth ? format(from, { day: 'numeric' }) : format(from, { day: 'numeric', month: 'long' });
  return `${start}–${format(to, { day: 'numeric', month: 'long', year: 'numeric' })}`;
}

/** "יום ג׳, 5.1" */
export const dayText = (day: string) => format(day, { weekday: 'short', day: 'numeric', month: 'numeric' });
export const whenText = (i: CalendarItem) => (i.allDay ? 'כל היום' : hours(i));

/** The screen of an item. A later time of a series has no screen of its own. */
export function itemPath(i: CalendarItem): string | null {
  const id = i.key.slice(i.key.indexOf(':') + 1);
  if (i.kind === 'event') return `/calendar/events/${id}`;
  return i.kind === 'task' ? `/tasks/${id}` : null;
}
