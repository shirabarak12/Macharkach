import { describe, expect, it } from 'vitest';
import type { AvailabilityRow, CalendarItem } from './calendar';
import { buildPlan, checkSteps, dayLimits, dayWindows, durationText, freeSlots, planCandidates, planProblems, ruleChoices, slotText, topTasks, type PlannableTask } from './planning';

const tz = 'Asia/Jerusalem';
const day = '2027-01-05'; // Tuesday
const now = `${day}T08:50`;
const calm = { mood: null, load: null };
const task = (id: string, more: Partial<PlannableTask> = {}): PlannableTask => ({
  id, title: id, description: null, category_id: null, status: 'not_started', urgency: null, due_date: null, due_at: null, scheduled_date: null, scheduled_start: null,
  scheduled_end: null, duration_minutes: null, timezone: tz, deleted_at: null, completed_at: null, created_at: '', version: 1, ...more,
});
const event = (start: string, end: string, more: Partial<CalendarItem> = {}): CalendarItem => ({
  key: `event:${start}`, kind: 'event', title: 'פגישה', categoryId: null, done: false, allDay: false, start: `${day}T${start}`, end: `${day}T${end}`, ...more,
});
const hours = [{ start: '09:00', end: '17:00' }];
const pick = (ref: number, more = {}) => ({ ref, minutes: 60, start: null, reason: 'כי כן', ...more });

describe('what matters most', () => {
  it('needs a reason, and takes three at most', () => {
    const top = topTasks([task('סתם'), task('דחוף', { urgency: 3 }), task('היום', { due_date: day }), task('עתידי', { scheduled_date: '2027-01-09', urgency: 3 }),
      task('נדחה', { postponed_count: 2 }), task('השבוע', { due_date: '2027-01-08' })], { today: day, tz });
    expect(top.map((t) => t.task.title)).toEqual(['היום', 'דחוף', 'השבוע']);
    expect(top[0]?.reason).toBe('חייבת להסתיים היום');
    expect(topTasks([task('סתם')], { today: day, tz })).toEqual([]);
  });
});

describe('free time', () => {
  const rows: AvailabilityRow[] = [{ weekday: 2, kind: 'available', start: '09:00', end: '17:00' }, { weekday: 2, kind: 'break', start: '12:00', end: '13:00' }];
  it('leaves out events, breaks and what already passed', () => {
    const slots = freeSlots(day, dayWindows(rows, day, null), [event('10:00', '11:00'), event('00:00', '00:00', { allDay: true, start: day, end: '2027-01-06' })], `${day}T09:10`);
    expect(slots.map(slotText)).toEqual([{ start: '09:15', end: '10:00' }, { start: '11:00', end: '12:00' }, { start: '13:00', end: '17:00' }]);
  });
  it('uses the chosen hours only for a day without its own', () => {
    expect(dayWindows(rows, day, { start: '20:00', end: '22:00' })).toHaveLength(2);
    expect(dayWindows(rows, '2027-01-06', { start: '20:00', end: '22:00' })).toEqual([{ start: '20:00', end: '22:00' }]);
    expect(dayWindows(rows, '2027-01-06', null)).toEqual([]);
  });
  it('an event over midnight takes its part of the day', () => {
    expect(freeSlots(day, [{ start: '00:00', end: '10:00' }], [event('23:00', '02:00', { start: '2027-01-04T23:00' })], '2027-01-04T12:00').map(slotText)).toEqual([{ start: '02:00', end: '10:00' }]);
  });
});

describe('building a plan', () => {
  const slots = freeSlots(day, hours, [event('10:00', '12:00')], now);
  it('never lands on an event or outside the hours, whatever the AI asked for', () => {
    const plan = buildPlan({ candidates: [task('א'), task('ב'), task('ג')], choices: [pick(0, { start: '10:30' }), pick(1, { start: '22:00' }), pick(2, { start: '15:00' }), pick(9), pick(0)], slots, feeling: calm, day, tz });
    expect(plan.items.map((i) => [i.taskId, i.start, i.minutes, i.estimated])).toEqual([['א', '09:00', 60, true], ['ב', '12:00', 60, true], ['ג', '15:00', 60, true]]);
  });
  it('keeps the length the user wrote', () => {
    const plan = buildPlan({ candidates: [task('א', { duration_minutes: 45 })], choices: [pick(0)], slots, feeling: calm, day, tz });
    expect(plan.items[0]).toMatchObject({ minutes: 45, estimated: false });
  });
  it('a loaded day gets fewer tasks, and says what was left', () => {
    const many = Array.from({ length: 8 }, (_, i) => task(`${i}`, { scheduled_date: day, ...(i === 7 && { due_date: day }) }));
    const choices = ruleChoices(many, day, tz);
    const usual = buildPlan({ candidates: many, choices, slots, feeling: calm, day, tz });
    const loaded = buildPlan({ candidates: many, choices, slots, feeling: { mood: null, load: 5 }, day, tz });
    expect([usual.items.length, loaded.items.length, loaded.left.length]).toEqual([6, 3, 5]);
    expect(loaded.items.some((i) => i.taskId === '7')).toBe(true); // it must be done today
    expect(dayLimits(400, { mood: 1, load: 5 }).tasks).toBe(2);
  });
  it('says when the tasks of the day need more time than there is', () => {
    const plan = buildPlan({ candidates: [task('א', { scheduled_date: day, duration_minutes: 480 })], choices: [pick(0)], slots, feeling: calm, day, tz });
    expect(plan).toEqual({ items: [], left: [{ taskId: 'א', reason: 'לא נשאר זמן פנוי ארוך מספיק' }], overload: { needed: 480, free: 360 } });
  });
  it('takes what was left behind or has no day, and leaves planned hours alone', () => {
    const list = [task('עבר', { scheduled_date: '2027-01-03' }), task('בלי'), task('מחר', { scheduled_date: '2027-01-06' }), task('בשעה', { scheduled_start: '2027-01-05T14:00:00Z' }),
      task('עברה השעה', { scheduled_start: '2027-01-05T06:00:00Z' }), task('בוצע', { status: 'completed' })];
    expect(planCandidates(list, day, now, tz).map((t) => t.title).sort()).toEqual(['בלי', 'עבר', 'עברה השעה']);
  });
});

describe('checking again before saving', () => {
  const check = (items: Array<[string, string, number]>, more = {}) =>
    planProblems({ day, items: items.map(([taskId, start, minutes]) => ({ taskId, start, minutes, version: 1 })), tasks: [task('א'), task('ב'), task('ג', { status: 'completed' })], calendar: [event('10:00', '11:00')], windows: hours, now, ...more });
  it('finds what changed since', () => {
    expect(check([['א', '09:00', 60], ['ב', '11:00', 30]])).toEqual({});
    expect(check([['א', '10:30', 60]])).toEqual({ א: 'באותה שעה יש: פגישה.' });
    expect(check([['א', '12:00', 60], ['ב', '12:30', 60]])).toEqual({ ב: 'באותה שעה יש: א.' });
    expect(check([['א', '16:30', 60]])).toEqual({ א: 'זה מחוץ לשעות הזמינות.' });
    expect(check([['א', '09:00', 60]], { now: `${day}T09:30` })).toEqual({ א: 'השעה הזאת כבר עברה.' });
    expect(Object.keys(check([['ג', '13:00', 30], ['אין', '14:00', 30]]))).toEqual(['ג', 'אין']);
  });
  it('a chosen task does not collide with its own earlier hour', () => {
    expect(check([['א', '13:30', 60]], { calendar: [event('13:00', '14:00', { key: 'task:א', kind: 'task' })] })).toEqual({});
  });
});

it('steps: no empty or repeated ones, and a sensible length', () => {
  expect(checkSteps({ steps: [' לפתוח קובץ ', '', 'לפתוח קובץ', 'לכתוב'], minutes: 62 })).toEqual({ steps: ['לפתוח קובץ', 'לכתוב'], minutes: 60 });
  expect(checkSteps({ steps: [], minutes: 99999 }).minutes).toBeNull();
  expect([30, 60, 90, 120, 200].map(durationText)).toEqual(['30 דקות', 'שעה', 'שעה ו-30 דקות', 'שעתיים', '3 שעות ו-20 דקות']);
});
