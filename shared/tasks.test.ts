import { describe, expect, it } from 'vitest';
import { classifyTaskError, emptyTaskForm, formToFields, hasDetails, isOverdue, pastDates, progressText, taskDateLabel, taskFormSchema, taskToForm, type TaskRow } from './tasks';
import { addDays, isValidDay, utcToZoned, zonedToUtcIso } from './zoned';

const TZ = 'Asia/Jerusalem';

describe('task form (FR02, S05)', () => {
  it('a title alone is enough', () => {
    expect(taskFormSchema.safeParse({ ...emptyTaskForm, title: 'לקנות חלב' }).success).toBe(true);
  });
  it('an empty or blank title is rejected with a Hebrew message', () => {
    const r = taskFormSchema.safeParse({ ...emptyTaskForm, title: '   ' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('יש להזין שם משימה');
  });
  it('invalid dates are rejected', () => {
    const r = taskFormSchema.safeParse({ ...emptyTaskForm, title: 'x', dueDate: '2026-02-30' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('התאריך לא תקין');
  });
  it('"when" may be a day without an hour, but not an hour without a day', () => {
    expect(taskFormSchema.safeParse({ ...emptyTaskForm, title: 'x', scheduledDate: '2026-12-10' }).success).toBe(true);
    expect(taskFormSchema.safeParse({ ...emptyTaskForm, title: 'x', scheduledTime: '10:00' }).success).toBe(false);
  });
  it('"more details" opens by itself only when something is filled there', () => {
    expect(hasDetails({ ...emptyTaskForm, title: 'x', scheduledDate: '2026-12-10', categoryId: 'c' })).toBe(false);
    expect(hasDetails({ ...emptyTaskForm, title: 'x', urgency: 3 })).toBe(true);
  });
  it('duration must be a positive whole number', () => {
    expect(taskFormSchema.safeParse({ ...emptyTaskForm, title: 'x', durationMinutes: 0 }).success).toBe(false);
    expect(taskFormSchema.safeParse({ ...emptyTaskForm, title: 'x', durationMinutes: 1.5 }).success).toBe(false);
  });
});

describe('form <-> fields', () => {
  it('due date and scheduled time stay independent', () => {
    const base = { ...emptyTaskForm, title: 'מצגת', dueDate: '2026-12-20', scheduledDate: '2026-12-10', scheduledTime: '09:00' };
    const a = formToFields(base, TZ);
    const b = formToFields({ ...base, scheduledDate: '2026-12-12' }, TZ);
    expect(a.due_date).toBe('2026-12-20');
    expect(b.due_date).toBe('2026-12-20');
    expect(a.scheduled_start).not.toBe(b.scheduled_start);
  });
  it('a day without an hour is kept as a day', () => {
    const f = formToFields({ ...emptyTaskForm, title: 'x', scheduledDate: '2026-12-10' }, TZ);
    expect(f).toMatchObject({ scheduled_date: '2026-12-10', scheduled_start: null, due_date: null });
    const row: TaskRow = { id: '1', ...f, deleted_at: null, completed_at: null, created_at: '', version: 1 };
    expect(taskToForm(row, TZ)).toMatchObject({ scheduledDate: '2026-12-10', scheduledTime: '' });
  });
  it('uses due_at only when a due time is given', () => {
    const f = formToFields({ ...emptyTaskForm, title: 'x', dueDate: '2026-12-20', dueTime: '18:00' }, TZ);
    expect(f.due_date).toBeNull();
    expect(f.due_at).toBe('2026-12-20T16:00:00.000Z');
  });
  it('computes the end from the duration', () => {
    const f = formToFields({ ...emptyTaskForm, title: 'x', scheduledDate: '2026-12-10', scheduledTime: '09:00', durationMinutes: 45 }, TZ);
    expect(f.scheduled_start).toBe('2026-12-10T07:00:00.000Z');
    expect(f.scheduled_end).toBe('2026-12-10T07:45:00.000Z');
  });
  it('round-trips through the database row shape', () => {
    const form = { ...emptyTaskForm, title: 'x', description: 'd', dueDate: '2026-12-20', dueTime: '18:00', scheduledDate: '2026-12-10', scheduledTime: '09:00', durationMinutes: 30, urgency: 3 as const };
    const f = formToFields(form, TZ);
    const row: TaskRow = { id: '1', ...f, deleted_at: null, completed_at: null, created_at: '', version: 1 };
    expect(taskToForm(row, TZ)).toEqual(form);
  });
});

describe('time zones', () => {
  it('converts Israel winter and summer time', () => {
    expect(zonedToUtcIso('2026-12-08', '09:00', TZ)).toBe('2026-12-08T07:00:00.000Z');
    expect(zonedToUtcIso('2026-07-08', '09:00', TZ)).toBe('2026-07-08T06:00:00.000Z');
    expect(utcToZoned('2026-07-08T06:00:00.000Z', TZ)).toEqual({ day: '2026-07-08', time: '09:00' });
  });
  it('validates days and adds days across months', () => {
    expect(isValidDay('2028-02-29')).toBe(true);
    expect(isValidDay('2027-02-29')).toBe(false);
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('list labels and overdue', () => {
  const row: TaskRow = {
    id: '1', title: 'x', description: null, category_id: null, status: 'not_started', urgency: null,
    due_date: '2026-12-07', due_at: null, scheduled_date: null, scheduled_start: '2026-12-08T07:00:00Z', scheduled_end: null,
    duration_minutes: null, timezone: TZ, deleted_at: null, completed_at: null, created_at: '', version: 1,
  };
  it('labels dates in Hebrew', () => {
    expect(taskDateLabel(row, TZ, '2026-12-08')).toEqual(['היום 09:00', 'עד 7.12']);
    expect(taskDateLabel({ ...row, due_date: null, scheduled_start: null, scheduled_date: '2026-12-09' }, TZ, '2026-12-08')).toEqual(['9.12']);
  });
  it('counts what was done today', () => {
    expect(progressText(2, 5)).toBe('הושלמו 2 מתוך 5');
    expect(progressText(1, 5)).toBe('הושלמה 1 מתוך 5');
    expect(progressText(3, 3)).toBe('כל 3 המשימות של היום הושלמו');
  });
  it('overdue only when open and past due', () => {
    expect(isOverdue(row, '2026-12-08', new Date())).toBe(true);
    expect(isOverdue({ ...row, status: 'completed' }, '2026-12-08', new Date())).toBe(false);
  });
});

describe('errors', () => {
  it('finds dates chosen in the past, but not ones that passed since', () => {
    const f = { ...emptyTaskForm, scheduledDate: '2026-12-25', dueDate: '2026-12-24' };
    expect(pastDates(f, emptyTaskForm, '2026-12-26')).toEqual(['scheduledDate', 'dueDate']);
    expect(pastDates(f, { ...f, dueDate: '' }, '2026-12-26')).toEqual(['dueDate']);
    expect(pastDates({ ...f, scheduledDate: '2026-12-26', dueDate: '' }, emptyTaskForm, '2026-12-26')).toEqual([]);
  });
  it('recognises a version conflict', () => {
    expect(classifyTaskError({ code: 'MK409', message: 'task changed elsewhere' })).toBe('conflict');
    expect(classifyTaskError({ code: 'MK404' })).toBe('not_found');
    expect(classifyTaskError({ message: 'Failed to fetch' })).toBe('network');
    expect(classifyTaskError({ code: 'server_unreachable' })).toBe('network');
  });
});
