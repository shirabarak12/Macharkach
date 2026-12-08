// Recurring tasks (FR02): the rule shape sent to the server, its Hebrew description, and the same
// day calculation the database uses (private.rule_days), for previews and tests.
import { z } from 'zod';
import { isValidDay } from './zoned';

export const FREQUENCIES = [
  { id: 'daily', label: 'יומית', unit: 'ימים', one: 'יום' },
  { id: 'weekly', label: 'שבועית', unit: 'שבועות', one: 'שבוע' },
  { id: 'monthly', label: 'חודשית', unit: 'חודשים', one: 'חודש' },
] as const;
export type Frequency = (typeof FREQUENCIES)[number]['id'];

/** 0 = Sunday, as in Postgres extract(dow). */
export const WEEKDAYS = [
  { id: 0, short: 'א׳', long: 'ראשון' },
  { id: 1, short: 'ב׳', long: 'שני' },
  { id: 2, short: 'ג׳', long: 'שלישי' },
  { id: 3, short: 'ד׳', long: 'רביעי' },
  { id: 4, short: 'ה׳', long: 'חמישי' },
  { id: 5, short: 'ו׳', long: 'שישי' },
  { id: 6, short: 'ש׳', long: 'שבת' },
] as const;

export type EndKind = 'none' | 'until' | 'count';

/** Form state of the recurrence section. frequency null = not recurring. */
export type RecurrenceForm = {
  frequency: Frequency | null;
  interval: number;
  weekdays: number[];
  endKind: EndKind;
  until: string;
  count: number | null;
};

export const noRecurrence: RecurrenceForm = { frequency: null, interval: 1, weekdays: [], endKind: 'none', until: '', count: null };

/** The rule as the RPCs take it. */
export type RecurrenceRuleInput = {
  frequency: Frequency;
  interval: number;
  weekdays: number[] | null;
  start: string;
  end_kind: EndKind;
  until: string | null;
  count: number | null;
};

/** The rule row as stored. */
export type RecurrenceRuleRow = {
  id: string;
  frequency: Frequency | string;
  repeat_interval: number;
  weekdays: number[] | null;
  anchor_local: string;
  until_date: string | null;
  max_count: number | null;
  replaced_by: string | null;
  stopped_at: string | null;
  version: number;
};

export const recurrenceFormSchema = z
  .object({
    frequency: z.enum(['daily', 'weekly', 'monthly']).nullable(),
    interval: z.number({ error: 'יש להזין מספר' }).int('יש להזין מספר שלם').min(1, 'לפחות 1').max(99, 'עד 99'),
    weekdays: z.array(z.number().int().min(0).max(6)),
    endKind: z.enum(['none', 'until', 'count']),
    until: z.string(),
    count: z.number({ error: 'יש להזין מספר' }).int('יש להזין מספר שלם').min(1, 'לפחות פעם אחת').max(500, 'עד 500 פעמים').nullable(),
  })
  .superRefine((v, ctx) => {
    if (!v.frequency) return;
    if (v.frequency === 'weekly' && v.weekdays.length === 0)
      ctx.addIssue({ code: 'custom', path: ['weekdays'], message: 'יש לבחור לפחות יום אחד בשבוע' });
    if (v.endKind === 'until' && !isValidDay(v.until))
      ctx.addIssue({ code: 'custom', path: ['until'], message: 'יש לבחור תאריך סיום' });
    if (v.endKind === 'count' && !v.count) ctx.addIssue({ code: 'custom', path: ['count'], message: 'יש להזין מספר פעמים' });
  });

/** Day of week (0 = Sunday) of a "YYYY-MM-DD" day. */
export function dayOfWeek(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}
function fromDayNumber(n: number): string {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

export function formToRule(form: RecurrenceForm, start: string): RecurrenceRuleInput | null {
  if (!form.frequency) return null;
  return {
    frequency: form.frequency,
    interval: form.interval,
    weekdays: form.frequency === 'weekly' ? [...form.weekdays].sort((a, b) => a - b) : null,
    start,
    end_kind: form.endKind,
    until: form.endKind === 'until' ? form.until : null,
    count: form.endKind === 'count' ? form.count : null,
  };
}

export function ruleToForm(rule: RecurrenceRuleRow, totalCount: number | null): RecurrenceForm {
  const frequency = FREQUENCIES.find((f) => f.id === rule.frequency)?.id ?? 'daily';
  return {
    frequency,
    interval: rule.repeat_interval,
    weekdays: rule.weekdays ?? [],
    endKind: totalCount ? 'count' : rule.until_date ? 'until' : 'none',
    until: rule.until_date ?? '',
    count: totalCount,
  };
}

/** Occurrence days from the start up to `to` (inclusive). Mirrors private.rule_days + the count limit. */
export function occurrenceDays(rule: RecurrenceRuleInput, to: string, limit = 1000): string[] {
  const start = dayNumber(rule.start);
  const last = Math.min(dayNumber(to), rule.until ? dayNumber(rule.until) : Infinity);
  const max = rule.count ?? Infinity;
  const startDow = dayOfWeek(rule.start);
  const [sy, sm, sd] = rule.start.split('-').map(Number) as [number, number, number];
  const out: string[] = [];
  for (let n = start; n <= last && out.length < Math.min(max, limit); n++) {
    const day = fromDayNumber(n);
    let hit: boolean;
    if (rule.frequency === 'daily') hit = (n - start) % rule.interval === 0;
    else if (rule.frequency === 'weekly') {
      const dow = dayOfWeek(day);
      const week = (n - dow - (start - startDow)) / 7;
      hit = (rule.weekdays ?? []).includes(dow) && week % rule.interval === 0;
    } else {
      const [y, m, d] = day.split('-').map(Number) as [number, number, number];
      hit = d === sd && ((y - sy) * 12 + m - sm) % rule.interval === 0;
    }
    if (hit) out.push(day);
  }
  return out;
}

/** The next `n` occurrence days from the start (for the preview under the form). */
export function nextOccurrences(rule: RecurrenceRuleInput, n: number): string[] {
  const horizon = fromDayNumber(dayNumber(rule.start) + 366 * 4);
  return occurrenceDays(rule, horizon, n);
}

function joinHebrew(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ו${items.at(-1) ?? ''}`;
}

export function formatDay(day: string): string {
  const [y, m, d] = day.split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
}

/** "כל יום", "כל 2 שבועות בימים ראשון ושלישי", "כל חודש ב-31 בחודש, 10 פעמים". */
export function describeRule(rule: RecurrenceRuleInput): string {
  const f = FREQUENCIES.find((x) => x.id === rule.frequency) ?? FREQUENCIES[0];
  let text = rule.interval === 1 ? `כל ${f.one}` : `כל ${rule.interval} ${f.unit}`;
  if (rule.frequency === 'weekly') {
    const days = (rule.weekdays ?? []).map((d) => WEEKDAYS[d]?.long ?? '');
    text += days.length === 1 ? ` ביום ${days[0] ?? ''}` : ` בימים ${joinHebrew(days)}`;
  }
  if (rule.frequency === 'monthly') text += ` ב-${Number(rule.start.slice(8))} בחודש`;
  if (rule.end_kind === 'until' && rule.until) text += `, עד ${formatDay(rule.until)}`;
  if (rule.end_kind === 'count' && rule.count) text += rule.count === 1 ? ', פעם אחת' : `, ${rule.count} פעמים`;
  return text;
}

/** Day-31 policy (architecture §9, default): months without the day are skipped. Shown for days 29-31. */
export function monthEndNotice(rule: Pick<RecurrenceRuleInput, 'frequency' | 'start'>): string | null {
  if (rule.frequency !== 'monthly') return null;
  const d = Number(rule.start.slice(8));
  if (d < 29) return null;
  return `בחודשים שאין בהם ${d} ימים, המשימה לא תופיע באותו חודש (למשל ${d === 29 ? 'בפברואר בשנה רגילה' : d === 30 ? 'בפברואר' : 'באפריל, ביוני, בספטמבר, בנובמבר ובפברואר'}).`;
}
