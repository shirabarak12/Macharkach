import { describe, expect, it } from 'vitest';
import { buckets, byCategory, checkSummary, percent, periodRange, ruleSummary, streakOf, weekFacts, weekStart, type PlannedTask } from './progress';
import { dueReminders, minutesLeftText } from './reminders';

const task = (day: string, done = false, category_id: string | null = null): PlannedTask => ({ id: day + String(done), day, done, category_id });

describe('progress', () => {
  it('has weeks from Sunday to Saturday', () => {
    expect(weekStart('2026-12-29')).toBe('2026-12-27');
    expect(weekStart('2026-12-27')).toBe('2026-12-27');
    expect(periodRange('week', '2027-01-02')).toEqual({ from: '2026-12-27', to: '2027-01-02' });
    expect(periodRange('last', '2026-12-29')).toEqual({ from: '2026-12-20', to: '2026-12-26' });
    expect(periodRange('month', '2026-12-29')).toEqual({ from: '2026-12-06', to: '2027-01-02' });
  });
  it('counts every task once, by days or by weeks', () => {
    const tasks = [task('2026-12-06', true), task('2026-12-27'), task('2027-01-02', true)];
    expect(buckets('month', '2026-12-06', tasks).map((b) => [b.label, b.done, b.total])).toEqual([
      ['6.12 עד 12.12', 1, 1], ['13.12 עד 19.12', 0, 0], ['20.12 עד 26.12', 0, 0], ['27.12 עד 2.1', 1, 2],
    ]);
    const week = buckets('week', '2026-12-27', tasks.slice(1));
    expect([week.length, week[0]?.label, week[6]?.done]).toEqual([7, 'ראשון 27.12', 1]);
  });
  it('puts tasks without a category in a row of their own', () => {
    const rows = byCategory([task('2026-12-27', true, 'a'), task('2026-12-28'), task('2026-12-29', false, 'a')], [{ id: 'a', name: 'בית', color: 'home' }, { id: 'b', name: 'ריק', color: 'work' }]);
    expect(rows.map((r) => [r.label, r.done, r.total])).toEqual([['בית', 1, 2], ['בלי קטגוריה', 0, 1]]);
  });
  it('rounds, and does not divide by zero', () => expect([percent(1, 3), percent(0, 0)]).toEqual([33, 0]));
});

describe('streak', () => {
  it('goes on until today ends, and keeps the best one', () => {
    const days = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-27', '2026-12-28'];
    expect(streakOf(days, '2026-12-28')).toEqual({ current: 2, best: 3 });
    expect(streakOf(days, '2026-12-29')).toEqual({ current: 2, best: 3 });
    expect(streakOf(days, '2026-12-30')).toEqual({ current: 0, best: 3 });
    expect(streakOf([], '2026-12-30')).toEqual({ current: 0, best: 0 });
  });
});

describe('weekly summary', () => {
  const p = { from: '2026-12-20', to: '2026-12-26', total: 3, done: 2, postponed: [], buckets: buckets('last', '2026-12-20', [task('2026-12-20', true), task('2026-12-20'), task('2026-12-22', true)]), categories: [] };
  const facts = weekFacts(p, '2026-12-29');
  it('drops invented numbers, diagnosis and blame', () => {
    const s = checkSummary({ facts: ['הושלמו 2 מתוך 3.', 'הושלמו 40 משימות.', 'יש כאן חרדה.', 'השבוע נכשל.', ' '], suggestions: ['לנסות 2 משימות ביום.'] }, facts);
    expect(s).toEqual({ byAi: true, facts: ['הושלמו 2 מתוך 3.'], suggestions: ['לנסות 2 משימות ביום.'] });
    expect(checkSummary({ facts: ['99'], suggestions: ['x'] }, facts)).toBeNull();
  });
  it('without AI says the same facts', () => {
    const s = ruleSummary(facts);
    expect(s.byAi).toBe(false);
    expect(s.facts).toEqual(['הושלמו 2 מתוך 3 המשימות שתוכננו לשבוע.', 'היום עם הכי הרבה משימות: ראשון (2).']);
    expect(s.suggestions).toHaveLength(1);
  });
});

describe('reminder', () => {
  const now = Date.parse('2026-12-29T10:00:00Z');
  const at = (minutes: number, shown = false) => ({ starts_at: new Date(now + minutes * 60_000).toISOString(), shown });
  it('is due from 15 minutes before until it begins, once', () => {
    expect(dueReminders([at(16), at(15), at(1), at(0), at(-3), at(10, true)], now)).toEqual([at(15), at(1)]);
  });
  it('says how long is left', () =>
    expect([14.2, 1, 0].map((m) => minutesLeftText(at(m).starts_at, now))).toEqual(['בעוד 15 דקות', 'בעוד דקה', 'מתחיל עכשיו']));
});
