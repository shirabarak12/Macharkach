import { randomBytes, randomUUID } from 'node:crypto';
import { localDay } from '../shared/dates';
import { addDays, zonedToUtcIso } from '../shared/zoned';
import { transaction, type Db, type Tx } from './db';
import { PARTICIPANTS, TZ } from './seed';

type Fields = { title: string; category?: string; day?: number; time?: string; due?: number; urgency?: 1 | 2 | 3; minutes?: number };
/** ago = the day it was done, counted back from today. */
type DoneTask = { title: string; category: string; ago: number };

const DANA: Fields[] = [
  { title: 'לסיים את המצגת לפגישה', category: 'עבודה וקריירה', day: 0, due: 1, urgency: 3, minutes: 60 },
  { title: 'לענות למיילים מהבוקר', category: 'עבודה וקריירה', day: 0, minutes: 30 },
  { title: 'לשלם חשבון חשמל', category: 'כספים ותשלומים', day: 0, due: 0, minutes: 15 },
  { title: 'קניות לסוף השבוע', category: 'קניות וסידורים', due: 2, minutes: 45 },
  { title: 'אימון יוגה', category: 'בריאות וכושר', day: 1, time: '18:30', minutes: 60 },
  { title: 'להתקשר לסבתא', category: 'משפחה וחברים', day: 2 },
  { title: 'לבחור ספר חדש', category: 'זמן לעצמי' },
];
const DANA_DONE: DoneTask[] = [
  { title: 'לשלוח סיכום פגישה', category: 'עבודה וקריירה', ago: 1 },
  { title: 'כביסה', category: 'בית ומשק בית', ago: 1 },
  { title: 'הליכה בפארק', category: 'בריאות וכושר', ago: 2 },
  { title: 'להזמין מתנה ליום הולדת', category: 'משפחה וחברים', ago: 3 },
  { title: 'לעדכן את התקציב', category: 'כספים ותשלומים', ago: 4 },
  { title: 'שיעור באנגלית', category: 'לימודים והתפתחות מקצועית', ago: 5 },
  { title: 'לסדר את שולחן העבודה', category: 'בית ומשק בית', ago: 6 },
  { title: 'להכין הצעה ללקוח', category: 'עבודה וקריירה', ago: 7 },
  { title: 'בדיקת דם', category: 'בריאות וכושר', ago: 8 },
  { title: 'ארוחת ערב עם חברים', category: 'משפחה וחברים', ago: 9 },
];
/** Moved three days in a row, so the app offers to break it into steps. */
const POSTPONED: Fields = { title: 'לסדר את הארון', category: 'בית ומשק בית', day: 0, minutes: 60 };
const DANA_EVENTS = [
  { title: 'פגישת צוות', category: 'עבודה וקריירה', day: 0, from: '11:00', to: '12:00' },
  { title: 'ארוחת צהריים עם מיכל', category: 'משפחה וחברים', day: 0, from: '13:00', to: '14:00' },
  { title: 'שיחה עם הבנק', category: 'כספים ותשלומים', day: 1, from: '12:00', to: '12:30' },
  { title: 'הרצאה בלימודים', category: 'לימודים והתפתחות מקצועית', day: 2, from: '17:00', to: '19:00' },
];
const DANA_NOTES = ['רעיון: ערב משחקים פעם בחודש', 'ספרים שהמליצו לי: לבדוק בספרייה'];

export async function demoIds(tx: Tx | Db): Promise<Map<string, string>> {
  const { rows } = await tx.query<{ id: string; email: string }>(`select id, email from auth.users where role = 'user' and email = any($1)`, [
    PARTICIPANTS.map((p) => p.email),
  ]);
  return new Map(rows.map((r) => [r.email, r.id]));
}

/**
 * Replaces what the four demo participants have with a week that is ready to be shown. All of it, or nothing.
 * Accounts, passwords, settings and the Google connection stay, and so does everybody else's data.
 */
export async function fillDemo(pool: Db): Promise<void> {
  await transaction(pool, async (tx) => {
    const ids = await demoIds(tx);
    if (ids.size !== PARTICIPANTS.length) throw new Error('the four demo accounts were not found');
    const all = [...ids.values()];
    const [dana, noam] = [ids.get('dana@macharkach.local') ?? '', ids.get('noam@macharkach.local') ?? ''];
    const today = localDay(new Date(), TZ);
    const at = (day: number, time: string) => zonedToUtcIso(addDays(today, day), time, TZ);

    /** As this person, with the rules of the app itself. */
    const as = async <T>(uid: string, fn: () => Promise<T>): Promise<T> => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid })]);
      await tx.query('set local role authenticated');
      const result = await fn();
      await tx.query('reset role');
      return result;
    };
    const value = async (sql: string, params: unknown[]) => (await tx.query<{ v: string }>(sql, params)).rows[0]?.v ?? '';
    const categoryOf = async (name?: string) =>
      name ? (await tx.query<{ id: string }>('select id from public.categories where name = $1 and archived_at is null', [name])).rows[0]?.id ?? null : null;
    const addTask = async (t: Fields) => {
      const start = t.day !== undefined && t.time ? at(t.day, t.time) : null;
      const fields = {
        title: t.title,
        category_id: await categoryOf(t.category),
        status: 'not_started',
        urgency: t.urgency ?? null,
        due_date: t.due === undefined ? null : addDays(today, t.due),
        scheduled_date: t.day === undefined || start ? null : addDays(today, t.day),
        scheduled_start: start,
        scheduled_end: start && t.minutes ? new Date(Date.parse(start) + t.minutes * 60_000).toISOString() : null,
        duration_minutes: t.minutes ?? null,
        timezone: TZ,
      };
      return value('select id as v from public.task_save(null, $1, null, $2)', [JSON.stringify(fields), randomUUID()]);
    };

    // Groups in which somebody else is a member too are left alone.
    await tx.query(
      `delete from public.groups g where exists (select 1 from public.group_members where group_id = g.id and user_id = any($1))
       and not exists (select 1 from public.group_members where group_id = g.id and user_id <> all($1))`,
      [all],
    );
    await tx.query('delete from public.tasks where owner_id = any($1) and shared_task_id is null', [all]);
    await tx.query('delete from public.recurrence_rules where owner_id = any($1)', [all]);
    for (const table of ['calendar_events', 'notes', 'brain_dumps', 'mood_checks', 'ai_proposals', 'active_days', 'weekly_summaries', 'availability'])
      await tx.query(`delete from public.${table} where user_id = any($1)`, [all]);

    // The other three keep the few tasks of the first start.
    for (const p of PARTICIPANTS)
      if (p.email !== 'dana@macharkach.local') await as(ids.get(p.email) ?? '', async () => { for (const t of p.tasks) await addTask(t); });

    const { done, postponed } = await as(dana, async () => {
      await tx.query('select public.availability_save($1)', [
        JSON.stringify(Array.from({ length: 7 }, (_, weekday) => ({ weekday, kind: 'available', start: '08:00', end: '21:00' }))),
      ]);
      for (const e of DANA_EVENTS)
        await tx.query('select public.event_save(null, $1, null, $2)', [
          JSON.stringify({ title: e.title, category_id: await categoryOf(e.category), starts_at: at(e.day, e.from), ends_at: at(e.day, e.to), timezone: TZ }),
          randomUUID(),
        ]);
      for (const body of DANA_NOTES) await tx.query('select public.note_save(null, $1, null, $2)', [body, randomUUID()]);
      for (const t of DANA) await addTask(t);
      const finished: Array<{ id: string; ago: number }> = [];
      for (const t of DANA_DONE) finished.push({ id: await addTask({ title: t.title, category: t.category, day: 0 }), ago: t.ago });
      return { done: finished, postponed: await addTask(POSTPONED) };
    });

    // The past week. The app itself refuses dates in the past, so this part is written directly.
    const history = (task: string, type: string, ago: number, from: string | null = null, to: string | null = null) =>
      tx.query(
        `insert into public.task_history (task_id, actor_id, event_type, local_day, created_at, old_schedule, new_schedule)
         values ($1, $2, $3, $4, $5, jsonb_build_object('scheduled_date', $6::date), jsonb_build_object('scheduled_date', $7::date))`,
        [task, dana, type, addDays(today, -ago), at(-ago, '09:00'), from, to],
      );
    const old = [postponed, ...done.map((t) => t.id)];
    await tx.query('delete from public.task_history where task_id = any($1)', [old]);
    for (const t of done) {
      await tx.query(
        `update public.tasks set scheduled_date = $2, status = 'completed', completed_at = $3, created_at = $4 where id = $1`,
        [t.id, addDays(today, -t.ago), at(-t.ago, '17:00'), at(-t.ago, '08:00')],
      );
      await history(t.id, 'created', t.ago);
      await history(t.id, 'completed', t.ago);
    }
    await tx.query('update public.tasks set created_at = $2 where id = $1', [postponed, at(-4, '08:00')]);
    for (const ago of [3, 2, 1]) await history(postponed, 'rescheduled', ago, addDays(today, -ago), addDays(today, 1 - ago));
    for (const [ago, mood, load] of [[3, 4, 2], [2, 3, 4], [1, 4, 3]] as const)
      await tx.query('insert into public.mood_checks (user_id, mood, load, local_day, created_at) values ($1, $2, $3, $4, $5)', [
        dana, mood, load, addDays(today, -ago), at(-ago, '09:30'),
      ]);

    // A group of two, with one task that is done and one that Noam took.
    const token = randomBytes(32).toString('hex'); // the invitation is used right here; there is no link that fits it
    const group = await as(dana, async () => {
      const id = await value('select public.group_create($1, $2) as v', ['הבית שלנו', randomUUID()]);
      await tx.query('select public.invite_create($1, $2)', [id, token]);
      return id;
    });
    await as(noam, () => tx.query('select public.invite_accept($1)', [token]));
    const shared = (title: string, due: number | null) =>
      value(
        `select public.shared_save(null, jsonb_build_object('list_id', (select id from public.group_lists where group_id = $1 limit 1), 'title', $2::text, 'due_date', $3::date), null, $4) as v`,
        [group, title, due === null ? null : addDays(today, due), randomUUID()],
      );
    const version = `(select version from public.shared_tasks where id = $1)`;
    await as(dana, async () => {
      await shared('לקנות חלב ולחם', 1);
      await shared('לתאם ביקור של טכנאי', 3);
    });
    await as(noam, async () => {
      await tx.query(`select public.shared_assign($1, $2, ${version})`, [await shared('להוריד את הזבל', 0), noam]);
      await tx.query(`select public.shared_complete($1, true, ${version})`, [await shared('להשקות את העציצים', null)]);
    });
    await tx.query('update public.updates set read_at = now() where user_id = any($1) and group_id = $2', [all, group]);
  });
}
