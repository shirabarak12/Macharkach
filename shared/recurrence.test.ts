import { describe, expect, it } from 'vitest';
import { describeRule, firstDays, followDay, formToRule, formToTemplate, noRecurrence, recurrenceErrors, ruleSchema, templateSchema, type RecurrenceRule } from './recurrence';
import { emptyTaskForm } from './tasks';

const rule = (r: Partial<RecurrenceRule>): RecurrenceRule => ({ frequency: 'daily', interval: 1, weekdays: null, start: '2027-01-01', until: null, count: null, ...r });

describe('days of a series (the same as in the database)', () => {
  it('daily with an interval', () => {
    expect(firstDays(rule({ interval: 3 }), 4)).toEqual(['2027-01-01', '2027-01-04', '2027-01-07', '2027-01-10']);
  });
  it('every two weeks on Sunday and Tuesday, starting in the middle of a week', () => {
    expect(firstDays(rule({ frequency: 'weekly', interval: 2, weekdays: [0, 2], start: '2027-01-04' }), 4)).toEqual(['2027-01-05', '2027-01-17', '2027-01-19', '2027-01-31']);
  });
  it('the 31st moves to the last day of a short month and comes back', () => {
    expect(firstDays(rule({ frequency: 'monthly', start: '2027-01-31' }), 4)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    expect(firstDays(rule({ frequency: 'monthly', start: '2028-01-31' }), 2)).toEqual(['2028-01-31', '2028-02-29']);
    expect(firstDays(rule({ frequency: 'monthly', start: '2027-02-28' }), 2, 31)).toEqual(['2027-02-28', '2027-03-31']);
  });
  it('stops at the end date, inclusive, or after N times', () => {
    expect(firstDays(rule({ until: '2027-01-03' }), 10)).toHaveLength(3);
    expect(firstDays(rule({ count: 2 }), 10)).toHaveLength(2);
  });
});

it('describes a series in words', () => {
  expect(describeRule(rule({}))).toBe('כל יום');
  expect(describeRule(rule({ interval: 2 }))).toBe('כל יומיים');
  expect(describeRule(rule({ interval: 3, until: '2027-02-01' }))).toBe('כל 3 ימים, עד 1.2.2027');
  expect(describeRule(rule({ frequency: 'weekly', interval: 2, weekdays: [0, 2] }))).toBe('כל שבועיים, בימים ראשון ושלישי');
  expect(describeRule(rule({ frequency: 'monthly', start: '2027-01-31', count: 10 }))).toBe('כל חודש ב-31, 10 פעמים');
});

describe('recurrence form', () => {
  it('needs a weekday, and a value for the chosen end', () => {
    const errors = (f: Partial<typeof noRecurrence>) => Object.keys(recurrenceErrors({ ...noRecurrence, frequency: 'daily', ...f }, '2027-01-10'));
    expect(errors({})).toEqual([]);
    expect(errors({ frequency: 'weekly' })).toEqual(['weekdays']);
    expect(errors({ interval: null })).toEqual(['interval']);
    expect(errors({ endKind: 'until', until: '2027-01-09' })).toEqual(['until']);
    expect(errors({ endKind: 'count' })).toEqual(['count']);
    expect(recurrenceErrors(noRecurrence, '')).toEqual({});
  });
  it('a weekly task follows its date, unless several days were chosen', () => {
    const weekly = { ...noRecurrence, frequency: 'weekly' as const, weekdays: [1] };
    expect(followDay(weekly, '2027-01-04', '2027-01-06').weekdays).toEqual([3]);
    expect(followDay({ ...weekly, weekdays: [1, 2] }, '2027-01-04', '2027-01-06').weekdays).toEqual([1, 2]);
    expect(followDay({ ...weekly, weekdays: [] }, '2027-01-04', '2027-01-06').weekdays).toEqual([]);
  });
  it('gives a rule and fields that the server accepts; the due date keeps its distance', () => {
    const form = { ...emptyTaskForm, title: ' ספורט ', scheduledDate: '2027-01-31', dueDate: '2027-02-02' };
    const template = formToTemplate(form, ['נעליים']);
    expect(template).toMatchObject({ title: 'ספורט', due_offset: 2, time: null });
    expect(templateSchema.safeParse(template).success).toBe(true);
    expect(ruleSchema.safeParse(formToRule({ ...noRecurrence, frequency: 'monthly' }, '2027-01-31')).success).toBe(true);
    expect(formToRule(noRecurrence, '2027-01-31')).toBeNull();
  });
});
