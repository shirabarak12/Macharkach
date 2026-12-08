import { describe, expect, it } from 'vitest';
import {
  describeRule,
  formToRule,
  monthEndNotice,
  nextOccurrences,
  noRecurrence,
  occurrenceDays,
  recurrenceFormSchema,
  type RecurrenceRuleInput,
} from './recurrence';

const rule = (r: Partial<RecurrenceRuleInput>): RecurrenceRuleInput => ({
  frequency: 'daily',
  interval: 1,
  weekdays: null,
  start: '2027-01-01',
  end_kind: 'none',
  until: null,
  count: null,
  ...r,
});

describe('occurrence days (same as the database)', () => {
  it('daily with an interval', () => {
    expect(occurrenceDays(rule({ interval: 3 }), '2027-01-10')).toEqual(['2027-01-01', '2027-01-04', '2027-01-07', '2027-01-10']);
  });
  it('every two weeks on Sunday and Tuesday', () => {
    expect(occurrenceDays(rule({ frequency: 'weekly', interval: 2, weekdays: [0, 2], start: '2027-01-03' }), '2027-01-31')).toEqual([
      '2027-01-03',
      '2027-01-05',
      '2027-01-17',
      '2027-01-19',
      '2027-01-31',
    ]);
  });
  it('monthly on the 31st skips months without that day', () => {
    expect(occurrenceDays(rule({ frequency: 'monthly', start: '2027-01-31' }), '2027-06-30')).toEqual(['2027-01-31', '2027-03-31', '2027-05-31']);
  });
  it('stops at the end date or after N times', () => {
    expect(occurrenceDays(rule({ end_kind: 'until', until: '2027-01-03' }), '2027-12-31')).toHaveLength(3);
    expect(nextOccurrences(rule({ end_kind: 'count', count: 2 }), 5)).toEqual(['2027-01-01', '2027-01-02']);
  });
});

describe('Hebrew description', () => {
  it('describes common rules', () => {
    expect(describeRule(rule({}))).toBe('כל יום');
    expect(describeRule(rule({ interval: 2 }))).toBe('כל 2 ימים');
    expect(describeRule(rule({ frequency: 'weekly', weekdays: [0, 2] }))).toBe('כל שבוע בימים ראשון ושלישי');
    expect(describeRule(rule({ frequency: 'weekly', weekdays: [5] }))).toBe('כל שבוע ביום שישי');
    expect(describeRule(rule({ frequency: 'monthly', start: '2027-01-31', end_kind: 'count', count: 10 }))).toBe('כל חודש ב-31 בחודש, 10 פעמים');
    expect(describeRule(rule({ end_kind: 'until', until: '2027-02-01' }))).toBe('כל יום, עד 1.2.2027');
  });
  it('explains the day-31 policy only when it matters', () => {
    expect(monthEndNotice({ frequency: 'monthly', start: '2027-01-31' })).toContain('לא תופיע');
    expect(monthEndNotice({ frequency: 'monthly', start: '2027-01-15' })).toBeNull();
    expect(monthEndNotice({ frequency: 'daily', start: '2027-01-31' })).toBeNull();
  });
});

describe('recurrence form', () => {
  it('not recurring is valid and gives no rule', () => {
    expect(recurrenceFormSchema.safeParse(noRecurrence).success).toBe(true);
    expect(formToRule(noRecurrence, '2027-01-01')).toBeNull();
  });
  it('weekly needs a day; an end needs its value', () => {
    expect(recurrenceFormSchema.safeParse({ ...noRecurrence, frequency: 'weekly' }).success).toBe(false);
    expect(recurrenceFormSchema.safeParse({ ...noRecurrence, frequency: 'daily', endKind: 'until' }).success).toBe(false);
    expect(recurrenceFormSchema.safeParse({ ...noRecurrence, frequency: 'daily', endKind: 'count', count: null }).success).toBe(false);
  });
});
