/** FR11: one reminder, 15 minutes before a task with an hour or an event. */
export const REMIND_BEFORE_MS = 15 * 60_000;

export type Reminder = { kind: 'task' | 'event'; id: string; title: string; starts_at: string; shown: boolean };

export const reminderLink = (r: Pick<Reminder, 'kind' | 'id'>) => (r.kind === 'task' ? `/tasks/${r.id}` : `/calendar/events/${r.id}`);

/** What it is time to remind of. Once it has begun there is nothing to remind of. */
export const dueReminders = <T extends Pick<Reminder, 'starts_at' | 'shown'>>(items: T[], now: number): T[] =>
  items.filter((r) => {
    const left = Date.parse(r.starts_at) - now;
    return !r.shown && left > 0 && left <= REMIND_BEFORE_MS;
  });

export function minutesLeftText(startsAt: string, now: number): string {
  const minutes = Math.ceil((Date.parse(startsAt) - now) / 60_000);
  if (minutes <= 0) return 'מתחיל עכשיו';
  return minutes === 1 ? 'בעוד דקה' : `בעוד ${minutes} דקות`;
}
