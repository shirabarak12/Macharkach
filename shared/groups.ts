import type { Reminder } from './reminders';
import { z } from 'zod';
import { dayLabel } from './tasks';
import { isValidDay, utcToZoned } from './zoned';

// Groups and shared tasks (PRD FR10, FR11).
const name = (empty: string) => z.string().trim().min(1, empty).max(60, 'השם ארוך מדי, עד 60 תווים');
export const groupNameSchema = name('יש לתת שם לקבוצה');
export const listNameSchema = name('יש לתת שם לרשימה');

export const sharedFormSchema = z.strictObject({
  listId: z.uuid(),
  title: z.string().trim().min(1, 'יש להזין שם משימה').max(200, 'השם ארוך מדי, עד 200 תווים'),
  description: z.string().max(5000, 'התיאור ארוך מדי'),
  dueDate: z.string().refine((d) => d === '' || isValidDay(d), 'התאריך לא תקין'),
});
export type SharedForm = z.infer<typeof sharedFormSchema>;

export type SharedTask = {
  id: string;
  group_id: string;
  list_id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  assignee_id: string | null;
  assignment: 'pending' | 'accepted' | null;
  completed_at: string | null;
  completed_by: string | null;
  version: number;
  /** My own copy, where I plan it. Only for the one who took the task. */
  my_copy: string | null;
};
export type GroupSummary = { id: string; name: string; members: number; open_tasks: number; waiting: number };
export type Person = { id: string; name: string | null };
/** Who gets the open tasks of someone who leaves: the next one by the order of joining, and after the last the first. */
export function nextInLine(people: Person[], leaving: string): Person | null {
  const i = people.findIndex((p) => p.id === leaving);
  return i < 0 || people.length < 2 ? null : (people[(i + 1) % people.length] ?? null);
}
export type GroupDetails = {
  id: string;
  name: string;
  people: Person[];
  lists: Array<{ id: string; name: string }>;
  tasks: SharedTask[];
  deleted: Array<{ id: string; title: string }>;
  invites: Array<{ id: string; created_by: string | null; expires_at: string }>;
};
export type Invite = { group_id: string; name: string; member: boolean; members: number };
export type HomeShared = SharedTask & { group_name: string; from: string | null };
export type Update = {
  id: string;
  kind: 'assigned' | 'declined' | 'completed' | 'left' | 'joined';
  /** The task, or the group when someone joined or left it. */
  title: string;
  group_id: string;
  group_name: string;
  actor: string | null;
  /** Someone left: how many open tasks passed on, and to whom. */
  moved?: { count: number; toMe: boolean; name: string | null };
  created_at: string;
  read_at: string | null;
};
/** A reminder that was shown, in the same list of updates. */
export type ShownReminder = Pick<Reminder, 'title' | 'starts_at'> & { id: string; kind: 'reminder'; item: Pick<Reminder, 'kind' | 'id'>; created_at: string; read_at: string };

/** Someone without a name, or who has left the group. */
export const NO_NAME = 'מישהו מהקבוצה';

/** No assumption about the person's gender: the sentence is about the task or the group. */
export function updateText(u: Pick<Update, 'kind' | 'title' | 'actor' | 'moved'>): string {
  const who = u.actor ?? NO_NAME;
  const what = `״${u.title}״`;
  if (u.kind === 'joined') return `הצטרפות חדשה לקבוצה ${what}: ${who}`;
  if (u.kind === 'left') {
    const { count = 0, toMe = false, name = null } = u.moved ?? {};
    const tasks = count === 1 ? 'משימה פתוחה אחת עברה' : `${count} משימות פתוחות עברו`;
    return `${who} כבר לא בקבוצה ${what}${count ? `. ${tasks} ${toMe ? 'אליך' : `אל ${name ?? NO_NAME}`}` : ''}`;
  }
  if (u.kind === 'assigned') return `${who}: אפשר לקחת את ${what}?`;
  if (u.kind === 'declined') return `${what} חזרה לרשימה בלי אחראי. התשובה של ${who}: לא הפעם`;
  return `${what} הושלמה על ידי ${who}`;
}

export function momentText(iso: string, tz: string, today: string): string {
  const { day, time } = utcToZoned(iso, tz);
  return `${dayLabel(day, today)} ${time}`;
}

export const membersText = (n: number) => (n === 1 ? 'חבר אחד בקבוצה' : `${n} חברים בקבוצה`);
export const openTasksText = (n: number) => (n === 0 ? 'אין משימות פתוחות' : n === 1 ? 'משימה פתוחה אחת' : `${n} משימות פתוחות`);

/** The address that invites. The secret is after the #, so it never reaches a server log. */
export const inviteLink = (origin: string, token: string) => `${origin}/join#${token}`;
