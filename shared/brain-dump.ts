import { z } from 'zod';
import { emptyTaskForm, type TaskForm } from './tasks';
import { isValidDay, isValidTime } from './zoned';

export const DUMP_MAX = 4000;
export const NOTE_MAX = 5000;
const MAX_ITEMS = 30;
const MAX_QUESTIONS = 3;

export type Suggestion = {
  kind: 'task' | 'note';
  /** The task's name, or the whole text of the note. */
  title: string;
  categoryId: string | null;
  day: string | null;
  time: string | null;
  dueDay: string | null;
  dueTime: string | null;
  urgency: 1 | 2 | 3 | null;
  /** The words it came from. */
  quote: string;
  /** An open task that looks the same. */
  duplicate: { id: string; title: string } | null;
};
export type Suggestions = { items: Suggestion[]; questions: string[] };
export type Answer = { question: string; answer: string };
export type BrainDump = {
  id: string;
  body: string;
  answers: Answer[];
  suggestions: Suggestions;
  saved: number[];
  created_at: string;
};
export type AiStatus = { enabled: boolean; connected: boolean };

/** What the AI must return. Loose on purpose: a wrong date drops the date, not the whole answer. */
export const aiOutputSchema = z.object({
  items: z.array(
    z.object({
      kind: z.enum(['task', 'note']),
      title: z.string(),
      category: z.string().nullish(),
      day: z.string().nullish(),
      time: z.string().nullish(),
      due_day: z.string().nullish(),
      due_time: z.string().nullish(),
      urgency: z.number().nullish(),
      quote: z.string(),
    }),
  ),
  questions: z.array(z.string()),
});
export type AiOutput = z.infer<typeof aiOutputSchema>;

/** Words without vowel points, punctuation or letter case. */
export function wordsOf(text: string): string[] {
  return text
    .normalize('NFKC')
    .replace(/[\u0591-\u05C7]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** "לקנות חלב" and "לקנות את החלב" are the same task: small words and the letter ה at the start do not count. */
function keyWords(title: string): Set<string> {
  return new Set(
    wordsOf(title)
      .filter((w) => !['את', 'של', 'על', 'עם', 'גם'].includes(w))
      .map((w) => (w.length > 3 && w.startsWith('ה') ? w.slice(1) : w)),
  );
}

export function sameTask(a: string, b: string): boolean {
  const [x, y] = [keyWords(a), keyWords(b)];
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / (x.size + y.size - shared) >= 0.75;
}

/** Most of the quoted words must really be in the text; otherwise the item was made up. "ואני" and "אני" count as the same word. */
function isFrom(quote: string, source: string[]): boolean {
  const words = wordsOf(quote);
  const near = (long: string, short: string) => long === short || (short.length > 1 && long.length - short.length <= 2 && long.endsWith(short));
  const found = words.filter((w) => source.some((s) => near(s, w) || near(w, s)));
  return words.length > 0 && found.length / words.length >= 0.7;
}

type Context = {
  /** The user's own words: the text and the answers. */
  source: string;
  today: string;
  categories: ReadonlyArray<{ id: string; name: string }>;
  openTasks: ReadonlyArray<{ id: string; title: string }>;
};

/** Fixed rules over the AI's answer, before anyone sees it (PRD FR07). */
export function checkSuggestions(output: AiOutput, { source, today, categories, openTasks }: Context): Suggestions {
  const said = wordsOf(source);
  const date = (day: string | null | undefined, time: string | null | undefined) => {
    const ok = day && isValidDay(day) && day >= today ? day : null;
    return { day: ok, time: ok && time && isValidTime(time) ? time : null };
  };
  const items: Suggestion[] = [];
  for (const raw of output.items) {
    const title = raw.title.trim();
    if (!title || !isFrom(raw.quote, said)) continue;
    if (items.some((i) => i.kind === raw.kind && sameTask(i.title, title))) continue;
    const isTask = raw.kind === 'task';
    const when = date(isTask ? raw.day : null, raw.time);
    const due = date(isTask ? raw.due_day : null, raw.due_time);
    items.push({
      kind: raw.kind,
      title: title.slice(0, isTask ? 200 : NOTE_MAX).trim(),
      categoryId: (isTask && categories.find((c) => c.name === raw.category?.trim())?.id) || null,
      day: when.day,
      time: when.time,
      dueDay: due.day,
      dueTime: due.time,
      urgency: isTask && (raw.urgency === 1 || raw.urgency === 2 || raw.urgency === 3) ? raw.urgency : null,
      quote: raw.quote.trim().slice(0, 300),
      duplicate: (isTask && openTasks.find((t) => sameTask(t.title, title))) || null,
    });
    if (items.length === MAX_ITEMS) break;
  }
  const questions = output.questions.map((q) => q.trim().slice(0, 200)).filter(Boolean).slice(0, MAX_QUESTIONS);
  return { items, questions };
}

export function suggestionToForm(s: Suggestion): TaskForm {
  return {
    ...emptyTaskForm,
    title: s.title,
    categoryId: s.categoryId,
    urgency: s.urgency,
    scheduledDate: s.day ?? '',
    scheduledTime: s.time ?? '',
    dueDate: s.dueDay ?? '',
    dueTime: s.dueTime ?? '',
  };
}

/** The first line names the task; the whole note stays in the description when there is more. */
export function noteToForm(body: string): TaskForm {
  const text = body.trim();
  const title = (text.split('\n')[0] ?? '').trim().slice(0, 200).trim();
  return { ...emptyTaskForm, title, description: title === text ? '' : text };
}

export function savedText(tasks: number, notes: number): string {
  const t = tasks === 1 ? 'משימה אחת' : tasks > 1 ? `${tasks} משימות` : '';
  const n = notes === 1 ? 'פתק אחד' : notes > 1 ? `${notes} פתקים` : '';
  if (t && n) return `נשמרו ${t} ו${notes === 1 ? '' : '-'}${n}.`;
  if (tasks === 1) return 'נשמרה משימה אחת.';
  if (notes === 1 && !t) return 'נשמר פתק אחד.';
  return `נשמרו ${t || n}.`;
}

/** Codes of the AI routes. The text the user wrote stays in every case. */
export const AI_ERROR_TEXT: Record<string, string> = {
  ai_off: 'ה-AI כבוי. אפשר להפעיל אותו בהגדרות, או לשמור את הטקסט כפתק.',
  ai_not_connected: 'ההצעות של ה-AI עוד לא זמינות. בינתיים אפשר לשמור את הטקסט כפתק.',
  ai_budget: 'השימוש החודשי ב-AI הסתיים. הוא יתחדש בתחילת החודש הבא, ובינתיים אפשר לשמור את הטקסט כפתק.',
  ai_busy: 'יש כרגע הרבה בקשות ל-AI. אפשר לנסות שוב מאוחר יותר, או לשמור את הטקסט כפתק.',
  ai_failed: 'הפעם ה-AI לא הצליח לסדר את הטקסט. אפשר לנסות שוב, או לשמור אותו כפתק.',
};
export const aiErrorText = (error: unknown): string => {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  return AI_ERROR_TEXT[code] ?? 'לא הצלחנו לסדר את הטקסט. הוא נשאר כאן, ואפשר לנסות שוב.';
};
