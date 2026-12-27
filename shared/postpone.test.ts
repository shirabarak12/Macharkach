import { describe, expect, it } from 'vitest';
import type { PlannableTask } from './planning';
import { alreadyThere, copyOf, isPostponement, lateWarning, postponed, suggestTimes, whereText } from './postpone';
import { emptyTaskForm } from './tasks';

const tz = 'Asia/Jerusalem';
const task = (id: string, more: Partial<PlannableTask> = {}): PlannableTask => ({
  id, title: id, description: null, category_id: null, status: 'not_started', urgency: null, due_date: null, due_at: null, scheduled_date: null, scheduled_start: null,
  scheduled_end: null, duration_minutes: null, timezone: tz, deleted_at: null, completed_at: null, created_at: '', version: 1, ...more,
});

describe('postponing', () => {
  it('is a later day or no day, not another hour or an earlier day', () => {
    const d = '2027-01-05';
    expect([isPostponement(d, '2027-01-06'), isPostponement(d, ''), isPostponement(d, d), isPostponement(d, '2027-01-04'), isPostponement('', d)]).toEqual([true, true, false, false, false]);
  });
  it('keeps the hour, the length and the due date', () => {
    const t = task('א', { scheduled_start: '2027-01-05T07:00:00Z', scheduled_end: '2027-01-05T07:45:00Z', duration_minutes: 45, due_date: '2027-01-05' });
    const moved = postponed(t, { day: '2027-01-06', time: '09:00' }, tz);
    expect(moved).toMatchObject({ scheduledDate: '2027-01-06', scheduledTime: '09:00', durationMinutes: 45, dueDate: '2027-01-05' });
    expect(lateWarning(moved)).toBe('זה אחרי ״חייב להסתיים עד״ (5.1.2027).');
    expect(postponed(t, { day: '', time: '' }, tz)).toMatchObject({ scheduledDate: '', scheduledTime: '' });
  });
  it('is late also on the last day, after the hour', () => {
    const f = { ...emptyTaskForm, scheduledDate: '2027-01-05', scheduledTime: '18:00', dueDate: '2027-01-05' };
    expect(lateWarning(f)).toBeNull();
    expect(lateWarning({ ...f, dueTime: '17:00' })).toContain('17:00');
  });
  it('says where to', () => {
    expect([whereText({ day: '2027-01-06', time: '09:00' }, '2027-01-05'), whereText({ day: '', time: '' }, '2027-01-05')]).toEqual(['מחר 09:00', 'ללא תאריך']);
  });
});

it('a suggested time is always free, and before the due date when possible', () => {
  const days = [{ day: '2027-01-06', slots: [{ from: 540, to: 570 }] }, { day: '2027-01-07', slots: [{ from: 540, to: 720 }] }];
  const tasks = [task('א', { duration_minutes: 60 }), task('ב', { due_date: '2027-01-06' }), task('ג')];
  const out = suggestTimes(tasks, [{ ref: 0, day: '2027-01-06', start: '09:00', reason: 'x' }, { ref: 2, day: '2027-01-07', start: '11:00', reason: 'שקט' }], days, tz);
  expect(Object.fromEntries(out.map((s) => [s.taskId, `${s.day} ${s.time}`]))).toEqual({ א: '2027-01-07 09:00', ב: '2027-01-06 09:00', ג: '2027-01-07 11:00' });
  expect(suggestTimes([task('א')], [], [{ day: '2027-01-06', slots: [] }], tz)[0]).toMatchObject({ day: '2027-01-06', time: '' });
});

it('a copy starts from the beginning, without a due date', () => {
  const t = task('א', { status: 'completed', due_date: '2027-01-05', scheduled_start: '2027-01-05T07:00:00Z', duration_minutes: 30, urgency: 3 });
  expect(copyOf(t, '2027-01-08', true, ['צעד'], tz)).toMatchObject({ status: 'not_started', due_date: null, scheduled_start: '2027-01-08T07:00:00.000Z', urgency: 3, subtasks: ['צעד'] });
  expect(copyOf(t, '2027-01-08', false, [], tz)).toMatchObject({ scheduled_date: '2027-01-08', scheduled_start: null });
  expect([alreadyThere('לקנות חלב', ['לקנות את החלב']), alreadyThere('א', ['ב'])]).toEqual(['לקנות את החלב', undefined]);
});
