import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { calendarItems } from '../../shared/calendar';
import { dayWindows, freeSlots, slotText, type PlannableTask } from '../../shared/planning';
import { copyOf, postponed, suggestTimes, whenOutputSchema, type Suggestions } from '../../shared/postpone';
import { formToFields } from '../../shared/tasks';
import { addDays, isValidTime, utcToZoned } from '../../shared/zoned';
import { askAi } from '../ai/ask';
import { aiKey } from '../ai/config';
import { whenInput, whenInstructions, whenOutput } from '../ai/planning';
import { readAvailability, readCalendar, readTimezone, TASK_EXTRAS } from '../calendar';
import type { Db, Tx } from '../db';
import { HttpError } from '../errors';
import { first, userRunner } from '../run';

const day = z.iso.date();
const time = z.string().refine((t) => t === '' || isValidTime(t));
const taskIds = z.array(z.uuid()).min(1).max(50).refine((ids) => new Set(ids).size === ids.length);
const postponeBody = z.strictObject({
  items: z
    .array(z.strictObject({ taskId: z.uuid(), version: z.number().int().positive(), day: z.union([day, z.literal('')]), time }).refine((i) => i.day !== '' || i.time === ''))
    .min(1)
    .max(50),
  operationId: z.uuid(),
});
const undoBody = z.strictObject({ operationId: z.uuid() });
const suggestBody = z.strictObject({ taskIds });
const copyBody = z.strictObject({ taskIds, day, keepHours: z.boolean(), operationId: z.uuid() });

const DAYS_AHEAD = 7;

/** The "מחרכך" button and copying a day (PRD FR08, FR09). */
export function postponeRoutes(app: FastifyInstance, pool: Db) {
  const run = userRunner(pool);

  /** In the order of `ids`. One that is missing refuses the whole request. */
  const readTasks = async (tx: Tx, ids: string[]) => {
    const { rows } = await tx.query<PlannableTask>(
      `select t.*, ${TASK_EXTRAS} from public.tasks t where t.id = any($1::uuid[]) and t.deleted_at is null and t.parent_id is null`,
      [ids],
    );
    return ids.map((id) => {
      const task = rows.find((t) => t.id === id);
      if (!task) throw new HttpError(404, 'MK404');
      return task;
    });
  };

  app.get('/api/postpone/today', (req) => run(req, async (tx) => ({ count: Number((await first(tx, 'select public.postponed_today() as n', [])).n) })));

  app.post('/api/postpone', (req) => {
    const b = postponeBody.parse(req.body);
    return run(req, async (tx, uid) => {
      const tz = await readTimezone(tx, uid);
      const tasks = await readTasks(tx, b.items.map((i) => i.taskId));
      const items = tasks.map((t, n) => {
        const { version, ...to } = b.items[n] as (typeof b.items)[number];
        const { scheduled_date, scheduled_start, scheduled_end } = formToFields(postponed(t, to, tz), tz);
        return { id: t.id, version, scheduled_date, scheduled_start, scheduled_end };
      });
      await tx.query('select public.tasks_postpone($1, $2)', [JSON.stringify(items), b.operationId]);
      return { ok: true };
    });
  });
  app.post('/api/postpone/undo', (req) => {
    const { operationId } = undoBody.parse(req.body);
    return run(req, async (tx) => {
      await tx.query('select public.tasks_postpone_undo($1)', [operationId]);
      return { ok: true };
    });
  });

  /** A free time in the coming week for each task. Without the AI, the first one that fits. */
  app.post('/api/postpone/suggest', async (req): Promise<Suggestions> => {
    const b = suggestBody.parse(req.body);
    const c = await run(req, async (tx, uid) => {
      const prefs = await first(tx, 'select ai_enabled, timezone from public.preferences where user_id = $1', [uid]);
      const tz = String(prefs.timezone);
      const z = utcToZoned(new Date().toISOString(), tz);
      const calendar = calendarItems(await readCalendar(tx, addDays(z.day, 1), addDays(z.day, DAYS_AHEAD), tz), tz);
      const hours = await readAvailability(tx);
      const days = Array.from({ length: DAYS_AHEAD }, (_, n) => {
        const d = addDays(z.day, n + 1);
        return { day: d, slots: freeSlots(d, dayWindows(hours, d, null), calendar.filter((i) => !b.taskIds.some((id) => i.key === `task:${id}`)), `${z.day}T${z.time}`) };
      });
      const categories = await tx.query<{ id: string; name: string }>('select id, name from public.categories');
      return {
        uid, tz, tasks: await readTasks(tx, b.taskIds),
        // A day without free hours is left out, unless no day has any.
        days: days.some((d) => d.slots.length) ? days.filter((d) => d.slots.length) : days,
        ask: prefs.ai_enabled === true && aiKey() !== null,
        categories: new Map(categories.rows.map((x) => [x.id, x.name])),
      };
    });
    const answer = !c.ask
      ? null
      : await askAi(pool, c.uid, {
          instructions: whenInstructions,
          schema: whenOutput,
          input: whenInput(c.tasks, c.days.map((d) => ({ day: d.day, free_windows: d.slots.map(slotText) })), c.categories, c.tz),
        }).catch((err: unknown) => {
          if (err instanceof HttpError && err.code.startsWith('ai_')) return null;
          throw err;
        });
    const output = whenOutputSchema.safeParse(answer);
    return { byAi: output.success, items: suggestTimes(c.tasks, output.success ? output.data.items : [], c.days, c.tz) };
  });

  // ---- Copying a day ----
  app.post('/api/days/copy', (req) => {
    const b = copyBody.parse(req.body);
    return run(req, async (tx, uid) => {
      const tz = await readTimezone(tx, uid);
      const tasks = await readTasks(tx, b.taskIds);
      const steps = await tx.query<{ parent_id: string; title: string }>(
        'select parent_id, title from public.tasks where parent_id = any($1::uuid[]) and deleted_at is null order by created_at, id',
        [b.taskIds],
      );
      const copies = tasks.map((t) => copyOf(t, b.day, b.keepHours, steps.rows.filter((s) => s.parent_id === t.id).map((s) => s.title), tz));
      await tx.query('select public.tasks_copy($1, $2)', [JSON.stringify(copies), b.operationId]);
      return { ok: true };
    });
  });
}
