import { describe, expect, it } from 'vitest';
import {
  addMinutes, availabilitySchema, calendarItems, conflicts, pastToday, eventFormSchema, eventFormToFields, eventItem, eventToForm, freeWindows, moveEvent, moveTask, newEventForm, nextHour,
  taskItem, timeWarnings, upcoming, type AvailabilityRow, type CalendarItem, type EventRow,
} from './calendar';
import { emptyTaskForm, formToFields, type TaskRow } from './tasks';

const TZ = 'Asia/Jerusalem';
const row = (form: ReturnType<typeof newEventForm>): EventRow => {
  const { happened, ...fields } = eventFormToFields(form, TZ);
  return { id: 'e', version: 1, completed_at: happened ? '2027-01-05T08:00:00Z' : null, ...fields };
};
const item = (key: string, start: string, end: string, more: Partial<CalendarItem> = {}): CalendarItem => ({
  key, kind: 'event', title: key, categoryId: null, done: false, allDay: start.length === 10, start, end, ...more,
});
const task = (more: Partial<TaskRow>): TaskRow => ({
  id: 't', title: 'x', description: null, category_id: null, status: 'not_started', urgency: null, due_date: null, due_at: null, scheduled_date: null, scheduled_start: null,
  scheduled_end: null, duration_minutes: null, timezone: TZ, deleted_at: null, completed_at: null, created_at: '', version: 1, ...more,
});

describe('placing items by the clock', () => {
  it('an event over midnight keeps both days', () => {
    const f = { ...newEventForm('2027-01-05', '22:00'), endDate: '2027-01-06', endTime: '01:30' };
    expect(eventItem(row(f), TZ)).toMatchObject({ allDay: false, start: '2027-01-05T22:00', end: '2027-01-06T01:30' });
    expect(eventToForm(row(f), TZ)).toEqual(f);
  });
  it('a whole-day event of two days ends the day after', () => {
    const f = { ...newEventForm('2027-01-05', null), allDay: true, endDate: '2027-01-06' };
    expect(eventItem(row(f), TZ)).toMatchObject({ allDay: true, start: '2027-01-05', end: '2027-01-07' });
    expect(eventToForm(row(f), TZ)).toMatchObject({ allDay: true, startDate: '2027-01-05', endDate: '2027-01-06' });
  });
  it('summer time moves nothing', () => {
    const before = row(newEventForm('2027-03-25', '09:00'));
    const after = row(newEventForm('2027-03-26', '09:00'));
    expect([before.starts_at, after.starts_at]).toEqual(['2027-03-25T07:00:00.000Z', '2027-03-26T06:00:00.000Z']);
    expect(eventItem(after, TZ).start).toBe('2027-03-26T09:00');
  });
  it('a task without a duration takes half an hour; without an hour, the whole day', () => {
    expect(taskItem(task({ scheduled_start: '2027-01-05T07:00:00Z' }), TZ)).toMatchObject({ start: '2027-01-05T09:00', end: '2027-01-05T09:30' });
    expect(taskItem(task({ scheduled_date: '2027-01-05' }), TZ)).toMatchObject({ allDay: true, end: '2027-01-06' });
    expect(taskItem(task({ due_date: '2027-01-05' }), TZ)).toBeNull();
    expect(addMinutes('2027-01-05T23:30', 60)).toBe('2027-01-06T00:30');
  });
  it('later times of a series are shown without being tasks', () => {
    const planned = [{ rule_id: 'r', task_id: 't', day: '2027-01-20', start_time: '18:00:00', duration_minutes: 60, title: 'חוג', category_id: null }];
    expect(calendarItems({ events: [], tasks: [], planned }, TZ)[0]).toMatchObject({ kind: 'planned', start: '2027-01-20T18:00', end: '2027-01-20T19:00' });
  });
});

it('an event that took place keeps its mark when it is edited or moved, and leaves what comes next', () => {
  const f = { ...newEventForm('2027-01-05', '09:00'), happened: true };
  const i = eventItem(row(f), TZ);
  expect(eventToForm(row(f), TZ)).toEqual(f);
  expect(moveEvent(f, { allDay: false, start: '2027-01-06T09:00', end: '2027-01-06T10:00' }).happened).toBe(true);
  expect(upcoming([i], '2027-01-05T08:00', 5)).toEqual([]);
  expect(pastToday([i], '2027-01-05T08:00')).toEqual([i]);
  expect(pastToday([i], '2027-01-06T08:00')).toEqual([]);
});

describe('moving', () => {
  it('a moved task keeps "must be done by"', () => {
    const form = { ...emptyTaskForm, title: 'x', dueDate: '2027-01-10', dueTime: '12:00', scheduledDate: '2027-01-05' };
    const moved = moveTask(form, '2027-01-06T14:30');
    expect(moved).toMatchObject({ scheduledDate: '2027-01-06', scheduledTime: '14:30', dueDate: '2027-01-10', dueTime: '12:00' });
    expect(formToFields(moved, TZ).due_at).toBe(formToFields(form, TZ).due_at);
    expect(moveTask(moved, '2027-01-07')).toMatchObject({ scheduledDate: '2027-01-07', scheduledTime: '' });
  });
  it('an event can move between hours and whole days', () => {
    const f = newEventForm('2027-01-05', '09:00');
    expect(moveEvent(f, { allDay: true, start: '2027-01-06', end: '2027-01-08' })).toMatchObject({ allDay: true, startDate: '2027-01-06', endDate: '2027-01-07' });
    expect(moveEvent(f, { allDay: false, start: '2027-01-06T23:00', end: '2027-01-07T00:00' })).toMatchObject({ startTime: '23:00', endDate: '2027-01-07', endTime: '00:00' });
  });
});

describe('warnings', () => {
  const week: AvailabilityRow[] = [
    { weekday: 2, kind: 'available', start: '09:00', end: '17:00' },
    { weekday: 2, kind: 'break', start: '12:00', end: '13:00' },
    { weekday: 2, kind: 'personal', start: '16:00', end: '18:00' },
  ];
  const tuesday = (from: string, to: string) => item('new', `2027-01-05T${from}`, `2027-01-05T${to}`);
  it('names what is at the same time; touching ends do not count', () => {
    const others = [item('פגישה', '2027-01-05T10:00', '2027-01-05T11:00'), item('חופש', '2027-01-05', '2027-01-06'), item('הושלם', '2027-01-05T10:00', '2027-01-05T11:00', { done: true })];
    expect(timeWarnings(tuesday('10:30', '11:30'), others, [])).toEqual(['באותה שעה יש גם: פגישה (10:00–11:00).']);
    expect(timeWarnings(tuesday('11:00', '12:00'), others, [])).toEqual([]);
    expect(conflicts([...others, tuesday('10:30', '11:30')]).map(([a, b]) => [a.key, b.key])).toEqual([['פגישה', 'new']]);
  });
  it('knows the available hours, the break and the personal time', () => {
    expect(freeWindows(week, 2)).toEqual([{ start: '09:00', end: '12:00' }, { start: '13:00', end: '16:00' }]);
    expect(freeWindows(week, 3)).toEqual([]);
    expect(timeWarnings(tuesday('09:00', '12:00'), [], week)).toEqual([]);
    expect(timeWarnings(tuesday('12:30', '13:30'), [], week)).toEqual(['זה בזמן ההפסקה.']);
    expect(timeWarnings(tuesday('15:30', '16:30'), [], week)).toEqual(['זה בזמן האישי.']);
    expect(timeWarnings(tuesday('08:00', '09:30'), [], week)).toEqual(['זה מחוץ לשעות הזמינות.']);
    expect(timeWarnings(tuesday('08:00', '09:30'), [], [])).toEqual([]);
  });
  it('refuses hours that end before they start', () => {
    expect(availabilitySchema.safeParse([{ weekday: 0, kind: 'available', start: '10:00', end: '09:00' }]).success).toBe(false);
  });
});

it('what comes next: by day, whole-day events first, then by hour, without what ended or was done', () => {
  const items = [
    item('late', '2027-01-05T18:00', '2027-01-05T19:00'), item('now', '2027-01-05T09:30', '2027-01-05T10:30'), item('over', '2027-01-05T08:00', '2027-01-05T09:00'),
    item('holiday', '2027-01-04', '2027-01-06'), item('day task', '2027-01-05', '2027-01-06', { kind: 'task' }), item('tomorrow', '2027-01-06T08:00', '2027-01-06T09:00'), item('trip', '2027-01-06', '2027-01-07'),
  ];
  expect(upcoming(items, '2027-01-05T10:00', 5).map((i) => i.key)).toEqual(['holiday', 'now', 'late', 'trip', 'tomorrow']);
  expect(upcoming(items, '2027-01-05T10:00', 2)).toHaveLength(2);
  expect(pastToday(items, '2027-01-05T10:00').map((i) => i.key)).toEqual(['over']);
  expect([nextHour('2027-01-05T15:52'), nextHour('2027-01-05T23:10')]).toEqual(['2027-01-05T16:00', '2027-01-06T00:00']);
});

it('the event form explains what is wrong', () => {
  const errors = (more: object) => eventFormSchema.safeParse({ ...newEventForm('2027-01-05', '09:00'), title: 'x', ...more }).error?.issues.map((i) => i.path[0]) ?? [];
  expect(errors({})).toEqual([]);
  expect(errors({ title: ' ' })).toEqual(['title']);
  expect(errors({ endTime: '08:00' })).toEqual(['endTime']);
  expect(errors({ endTime: '' })).toEqual(['endTime']);
  expect(errors({ endDate: '2027-01-04' })).toEqual(['endDate']);
  expect(errors({ allDay: true, endTime: '08:00' })).toEqual([]);
});

describe('events from Google', () => {
  const google = (more: object) => ({ id: 'g', title: 'Google', start_date: null, end_date: null, starts_at: '2027-01-05T07:00:00Z', ends_at: '2027-01-05T08:00:00Z', free: false, ...more });
  const items = (more: object) => calendarItems({ events: [], tasks: [], planned: [], google: [google(more)] }, TZ);
  const mine = item('mine', '2027-01-05T09:30', '2027-01-05T10:30');

  it('take their hour, unless Google says the time is free', () => {
    expect(items({})[0]).toMatchObject({ key: 'google:g', kind: 'google', start: '2027-01-05T09:00', end: '2027-01-05T10:00' });
    expect(conflicts([...items({}), mine])).toHaveLength(1);
    expect(conflicts([...items({ free: true }), mine])).toHaveLength(0);
  });
  it('come next like any other event, whole days too, and are not marked as ones that took place', () => {
    const day = { starts_at: null, ends_at: null, start_date: '2027-01-05', end_date: '2027-01-05' };
    expect(upcoming(items(day), '2027-01-05T08:00', 5)).toHaveLength(1);
    expect(pastToday(items({}), '2027-01-05T20:00')).toEqual([]);
  });
});
