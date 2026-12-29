import { z } from 'zod';
import { dayNumber } from './dates';
import { addDays } from './zoned';

/** FR14. "month" is the last four weeks, so that whole weeks are compared. */
export const PERIODS = [
  { id: 'week', label: 'השבוע' },
  { id: 'last', label: 'השבוע שעבר' },
  { id: 'month', label: 'ארבעה שבועות' },
] as const;
export type Period = (typeof PERIODS)[number]['id'];
export const periodSchema = z.enum(['week', 'last', 'month']);

const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
/** 1970-01-01 was a Thursday. */
const weekday = (day: string) => (dayNumber(day) + 4) % 7;
export const weekStart = (day: string) => addDays(day, -weekday(day));
const short = (day: string) => `${Number(day.slice(8))}.${Number(day.slice(5, 7))}`;

export function periodRange(period: Period, today: string): { from: string; to: string } {
  const sunday = weekStart(today);
  if (period === 'last') return { from: addDays(sunday, -7), to: addDays(sunday, -1) };
  return { from: period === 'month' ? addDays(sunday, -21) : sunday, to: addDays(sunday, 6) };
}
export const rangeText = ({ from, to }: { from: string; to: string }) => `${short(from)} עד ${short(to)}`;

export type PlannedTask = { id: string; category_id: string | null; day: string; done: boolean };
export type Count = { key: string; label: string; total: number; done: number };
export type CategoryCount = Count & { color: string | null };
export type Streak = { current: number; best: number };
export type Summary = { byAi: boolean; facts: string[]; suggestions: string[] };
export type Progress = {
  from: string;
  to: string;
  total: number;
  done: number;
  buckets: Count[];
  categories: CategoryCount[];
  postponed: Array<{ id: string; title: string; times: number }>;
  streak: Streak;
  summary: (Summary & { created_at: string }) | null;
};

export const percent = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);

const count = (key: string, label: string, tasks: PlannedTask[]): Count => ({ key, label, total: tasks.length, done: tasks.filter((t) => t.done).length });

/** A week by days, four weeks by weeks. Each task is counted once. */
export function buckets(period: Period, from: string, tasks: PlannedTask[]): Count[] {
  if (period !== 'month')
    return DAYS.map((label, i) => {
      const day = addDays(from, i);
      return count(day, `${label} ${short(day)}`, tasks.filter((t) => t.day === day));
    });
  return [0, 7, 14, 21].map((i) => {
    const start = addDays(from, i);
    const end = addDays(start, 6);
    return count(start, rangeText({ from: start, to: end }), tasks.filter((t) => t.day >= start && t.day <= end));
  });
}

export function byCategory(tasks: PlannedTask[], categories: Array<{ id: string; name: string; color: string }>): CategoryCount[] {
  const known = categories.map((c) => ({ ...count(c.id, c.name, tasks.filter((t) => t.category_id === c.id)), color: c.color }));
  const ids = new Set(categories.map((c) => c.id));
  const none = { ...count('none', 'בלי קטגוריה', tasks.filter((t) => !t.category_id || !ids.has(t.category_id))), color: null };
  return [...known, none].filter((c) => c.total > 0).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'he'));
}

/** Days in a row up to today, or up to yesterday while today is still open. */
export function streakOf(days: string[], today: string): Streak {
  const numbers = [...new Set(days.map(dayNumber))].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let last = Number.NaN;
  for (const n of numbers) {
    run = n === last + 1 ? run + 1 : 1;
    last = n;
    best = Math.max(best, run);
  }
  const open = dayNumber(today) - last;
  return { current: open === 0 || open === 1 ? run : 0, best };
}
export const daysText = (n: number) => (n === 1 ? 'יום אחד' : n === 2 ? 'יומיים' : `${n} ימים`);

// ---- The weekly summary: only totals, never names of tasks ----
export type WeekFacts = {
  week: { from: string; to: string; is_over: boolean };
  planned: number;
  completed: number;
  percent: number;
  postponed: number;
  days: Array<{ day: string; planned: number; completed: number }>;
  categories: Array<{ name: string; planned: number; completed: number }>;
};
export function weekFacts(p: Pick<Progress, 'from' | 'to' | 'total' | 'done' | 'buckets' | 'categories' | 'postponed'>, today: string): WeekFacts {
  return {
    week: { from: p.from, to: p.to, is_over: today > p.to },
    planned: p.total,
    completed: p.done,
    percent: percent(p.done, p.total),
    postponed: p.postponed.length,
    days: p.buckets.map((b, i) => ({ day: DAYS[i] ?? b.label, planned: b.total, completed: b.done })),
    categories: p.categories.map((c) => ({ name: c.label, planned: c.total, completed: c.done })),
  };
}

export const summaryOutputSchema = z.object({ facts: z.array(z.string()), suggestions: z.array(z.string()) });

const DIAGNOSIS = /דיכאו|חרד[הת]|אבחו|אבחנ|הפרע[הת]|קשב|ADHD|שחיק|עצלנ|נכשל|כישלון/i;

/** A sentence stays only when each number in it is a real one, and it does not judge or diagnose. null: nothing usable is left. */
export function checkSummary(output: z.infer<typeof summaryOutputSchema>, facts: WeekFacts): Summary | null {
  const real = new Set(JSON.stringify([facts.planned, facts.completed, facts.percent, facts.postponed, facts.planned - facts.completed, facts.days, facts.categories]).match(/\d+/g));
  const clean = (list: string[], max: number, numbers: boolean) =>
    list
      .map((s) => s.trim())
      .filter((s) => s && s.length <= 200 && !DIAGNOSIS.test(s) && (!numbers || (s.match(/\d+/g) ?? []).every((n) => real.has(n))))
      .slice(0, max);
  const result = { byAi: true, facts: clean(output.facts, 4, true), suggestions: clean(output.suggestions, 2, false) };
  return result.facts.length ? result : null;
}

const tasksText = (n: number) => (n === 1 ? 'משימה אחת' : `${n} משימות`);

/** Without the AI: the same facts in fixed sentences. */
export function ruleSummary(f: WeekFacts): Summary {
  const busiest = f.days.reduce((a, b) => (b.planned > a.planned ? b : a));
  const main = f.categories[0];
  const facts = [f.planned === 1 ? `תוכננה משימה אחת${f.completed ? ', והיא הושלמה' : ''}.` : `הושלמו ${f.completed} מתוך ${f.planned} המשימות שתוכננו לשבוע.`];
  if (f.planned > 1) facts.push(`היום עם הכי הרבה משימות: ${busiest.day} (${busiest.planned}).`);
  if (main && f.categories.length > 1) facts.push(`הקטגוריה עם הכי הרבה משימות: ${main.name} (${main.planned}).`);
  if (f.postponed) facts.push(f.postponed === 1 ? 'משימה אחת עברה למועד אחר.' : `${tasksText(f.postponed)} עברו למועד אחר.`);
  const suggestions: string[] = [];
  if (f.week.is_over && f.planned >= 4 && f.percent < 50) suggestions.push('אפשר לתכנן קצת פחות לשבוע הבא ולהשאיר זמן פנוי.');
  if (f.postponed) suggestions.push('משימה שעברה למועד אחר אפשר לפרק לצעדים קטנים.');
  if (!suggestions.length) suggestions.push('אפשר להשאיר גם בשבוע הבא קצת זמן פנוי בין המשימות.');
  return { byAi: false, facts, suggestions };
}
