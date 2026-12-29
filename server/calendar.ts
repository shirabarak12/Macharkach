import { calendarItems, type AvailabilityRow, type CalendarData } from '../shared/calendar';
import { dayWindows, freeSlots, type PlannableTask, type Window } from '../shared/planning';
import { utcToZoned } from '../shared/zoned';
import type { Tx } from './db';
import { first } from './run';

/** What the lists, the calendar and the planning show besides the task's own columns. */
export const TASK_EXTRAS = `
  (select count(*) from public.tasks s where s.parent_id = t.id and s.deleted_at is null) as subtasks_total,
  (select count(*) from public.tasks s where s.parent_id = t.id and s.deleted_at is null and s.status = 'completed') as subtasks_done,
  (select count(*) from public.task_history h where h.task_id = t.id and h.postponed and h.reversed_at is null) as postponed_count,
  exists (select 1 from public.recurrence_rules r where r.id = t.recurrence_id and r.stopped_at is null) as recurring,
  (select jsonb_build_object('id', g.id, 'name', g.name) from public.shared_tasks st join public.groups g on g.id = st.group_id where st.id = t.shared_task_id) as shared_group`;

export async function readTimezone(tx: Tx, uid: string): Promise<string> {
  return String((await first(tx, 'select timezone from public.preferences where user_id = $1', [uid])).timezone);
}

/** Everything between two local days, both included. */
export async function readCalendar(tx: Tx, from: string, to: string, tz: string) {
  await tx.query('select public.recurrence_catch_up()');
  const range = [from, to, tz];
  const events = await tx.query(
    `select * from public.calendar_events
     where (start_date <= $2::date and end_date >= $1::date)
       or (starts_at < (($2::date + 1)::timestamp at time zone $3) and ends_at > ($1::date::timestamp at time zone $3))
     order by coalesce(starts_at, start_date::timestamp at time zone $3), id`,
    range,
  );
  const tasks = await tx.query(
    `select t.*, ${TASK_EXTRAS} from public.tasks t
     where t.deleted_at is null and t.parent_id is null
       and (t.scheduled_date between $1::date and $2::date
         or (t.scheduled_start < (($2::date + 1)::timestamp at time zone $3)
           and coalesce(t.scheduled_end, t.scheduled_start + interval '30 minutes') > ($1::date::timestamp at time zone $3)))
     order by coalesce(t.scheduled_start, t.scheduled_date::timestamp at time zone $3), t.id`,
    range,
  );
  const google = await tx.query(
    `select id, title, start_date, end_date, starts_at, ends_at, free from public.google_events
     where (start_date <= $2::date and end_date >= $1::date)
       or (starts_at < (($2::date + 1)::timestamp at time zone $3) and ends_at > ($1::date::timestamp at time zone $3))
     order by coalesce(starts_at, start_date::timestamp at time zone $3), id`,
    range,
  );
  const planned = await tx.query('select * from public.recurrence_planned($1, $2)', [from, to]);
  return { events: events.rows, tasks: tasks.rows, planned: planned.rows, google: google.rows } as CalendarData<PlannableTask>;
}

export async function readAvailability(tx: Tx): Promise<AvailabilityRow[]> {
  const { rows } = await tx.query<AvailabilityRow>(
    `select weekday, kind, to_char(start_local, 'HH24:MI') as start, to_char(end_local, 'HH24:MI') as "end"
     from public.availability order by weekday, start_local`,
  );
  return rows;
}

export async function readOpenTasks(tx: Tx): Promise<PlannableTask[]> {
  const { rows } = await tx.query<PlannableTask>(
    `select t.*, ${TASK_EXTRAS} from public.tasks t
     where t.deleted_at is null and t.parent_id is null and t.status <> 'completed' order by t.created_at, t.id`,
  );
  return rows;
}

/** The free hours of a day, as the planning sees them. */
export async function readDay(tx: Tx, day: string, tz: string, chosen: Window | null) {
  const z = utcToZoned(new Date().toISOString(), tz);
  const now = `${z.day}T${z.time}`;
  const calendar = calendarItems(await readCalendar(tx, day, day, tz), tz);
  const windows = dayWindows(await readAvailability(tx), day, chosen);
  return { now, calendar, windows, slots: freeSlots(day, windows, calendar, now) };
}

