import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  buildPlan, checkSteps, dayLimits, planCandidates, planOutputSchema, planProblems, ruleChoices, slotText, stepsOutputSchema, topTasks,
  type DayFeeling, type PlanPayload, type PlannableTask,
} from '../../shared/planning';
import { dayPart } from '../../shared/dates';
import { zonedToUtcIso, addDays, isValidTime, utcToZoned } from '../../shared/zoned';
import { addMinutes } from '../../shared/calendar';
import { askAi } from '../ai/ask';
import { aiKey } from '../ai/config';
import { planInput, planInstructions, planOutput, stepsInput, stepsInstructions, stepsOutput } from '../ai/planning';
import { readDay, readOpenTasks, readTimezone, TASK_EXTRAS } from '../calendar';
import type { Db, Tx } from '../db';
import { HttpError } from '../errors';
import { first, userRunner } from '../run';

const idParams = z.object({ id: z.uuid() });
const version = z.number().int().positive();
const time = z.string().refine(isValidTime);
const windowField = z.strictObject({ start: time, end: time }).refine((w) => w.end > w.start).nullable();
const dayField = z.iso.date();
const planBody = z.strictObject({ day: dayField, window: windowField });
const minutes = z.number().int().min(1).max(1440);
const approveBody = z.strictObject({
  items: z.array(z.strictObject({ taskId: z.uuid(), version, start: time, minutes })).min(1).max(40),
  operationId: z.uuid(),
});
const level = z.number().int().min(1).max(5).nullable();
const moodBody = z.strictObject({ mood: level, load: level }).refine((b) => b.mood !== null || b.load !== null);
const stepsBody = z.strictObject({
  titles: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
  minutes: minutes.nullable(),
  expectedVersion: version,
  operationId: z.uuid(),
});

/** A proposal for a day is good for half an hour (architecture §10). */
const PLAN_MINUTES = 30;

type PlanRow = { id: string; payload: PlanPayload; target_day: string; state: string; created_at: string };

/** Planning a day, breaking a task into steps, mood and load (PRD FR07, FR12). */
export function planningRoutes(app: FastifyInstance, pool: Db) {
  const run = userRunner(pool);

  // ---- Mood and load ----
  app.get('/api/mood', (req) =>
    run(req, async (tx) => (await tx.query('select id, mood, load, local_day, created_at from public.mood_checks order by created_at desc, id desc limit 200')).rows),
  );
  app.post('/api/mood', (req) => {
    const b = moodBody.parse(req.body);
    return run(req, (tx) => first(tx, 'select id, mood, load, local_day, created_at from public.mood_save($1, $2)', [b.mood, b.load]));
  });
  const deleteMood = (tx: Tx, id: string | null) => tx.query('select public.mood_delete($1)', [id]).then(() => ({ ok: true }));
  app.delete('/api/mood', (req) => run(req, (tx) => deleteMood(tx, null)));
  app.delete('/api/mood/:id', (req) => {
    const { id } = idParams.parse(req.params);
    return run(req, (tx) => deleteMood(tx, id));
  });

  // ---- What matters most today ----
  app.get('/api/top', (req) =>
    run(req, async (tx, uid) => {
      await tx.query('select public.recurrence_catch_up()');
      const tz = await readTimezone(tx, uid);
      return topTasks(await readOpenTasks(tx), { today: utcToZoned(new Date().toISOString(), tz).day, tz });
    }),
  );

  // ---- A proposal for a day ----
  /** Everything the proposal is made of. Read in one short transaction, before the AI is asked. */
  const readContext = async (tx: Tx, uid: string, day: string, window: PlanPayload['window']) => {
    const prefs = await first(tx, 'select ai_enabled, proactive_enabled, timezone from public.preferences where user_id = $1', [uid]);
    const tz = String(prefs.timezone);
    const { now, windows, slots } = await readDay(tx, day, tz, window);
    if (day < now.slice(0, 10) || day > addDays(now.slice(0, 10), 60)) throw new HttpError(400, 'invalid_input');
    const candidates = planCandidates(await readOpenTasks(tx), day, now, tz);
    const categories = await tx.query<{ id: string; name: string }>('select id, name from public.categories');
    // Only a report of the planned day itself counts, and only the last one.
    const report = await tx.query<DayFeeling>('select mood, load from public.mood_checks where local_day = $1 order by created_at desc, id desc limit 1', [day]);
    return {
      uid, day, tz, windows, slots, candidates,
      askAi: prefs.ai_enabled === true && aiKey() !== null,
      morning: prefs.proactive_enabled === true,
      categories: new Map(categories.rows.map((c) => [c.id, c.name])),
      feeling: report.rows[0] ?? { mood: null, load: null },
      window,
    };
  };
  type Context = Awaited<ReturnType<typeof readContext>>;

  /** The AI chooses and explains, the rules place. null: there is no answer from the AI. */
  const askForPlan = async (c: Context): Promise<PlanPayload | null> => {
    const free = c.slots.reduce((sum, s) => sum + s.to - s.from, 0);
    if (!c.askAi || !c.candidates.length || !free) return null;
    const raw = await askAi(pool, c.uid, {
      instructions: planInstructions,
      schema: planOutput,
      input: planInput({ ...c, windows: c.slots.map(slotText), limits: dayLimits(free, c.feeling) }),
    });
    const output = planOutputSchema.safeParse(raw);
    if (!output.success) return null;
    const built = buildPlan({ ...c, choices: output.data.plan });
    // An answer without one usable task is no answer.
    if (!built.items.length) return null;
    return { window: c.window, byAi: true, note: output.data.note?.trim().slice(0, 200) || null, feeling: c.feeling, ...built };
  };
  const planByRules = (c: Context): PlanPayload => ({
    window: c.window, byAi: false, note: null, feeling: c.feeling, ...buildPlan({ ...c, choices: ruleChoices(c.candidates, c.day, c.tz) }),
  });
  /** No AI, no budget or a bad answer: the fixed rules still give a proposal. Anything else is a real failure. */
  const noAnswer = (err: unknown) => {
    if (err instanceof HttpError && err.code.startsWith('ai_')) return null;
    throw err;
  };

  const withTasks = async (tx: Tx, plan: PlanRow | undefined) => {
    if (!plan) return { plan: null, tasks: [] };
    const ids = [...plan.payload.items, ...plan.payload.left].map((i) => i.taskId);
    const tasks = await tx.query<PlannableTask>(`select t.*, ${TASK_EXTRAS} from public.tasks t where t.id = any($1::uuid[]) and t.deleted_at is null`, [ids]);
    return { plan: { ...plan, expired: isOld(plan) }, tasks: tasks.rows };
  };
  const isOld = (plan: PlanRow) => Date.now() - Date.parse(plan.created_at) > PLAN_MINUTES * 60_000;

  app.get('/api/plans', (req) => {
    const { day } = z.object({ day: dayField }).parse(req.query);
    return run(req, async (tx) => {
      const { rows } = await tx.query<PlanRow>(
        `select * from public.ai_proposals where target_day = $1 and state = 'open' and payload is not null order by created_at desc limit 1`,
        [day],
      );
      return withTasks(tx, rows[0]);
    });
  });
  app.post('/api/plans', async (req, reply) => {
    const b = planBody.parse(req.body);
    let left = false;
    reply.raw.on('close', () => (left = !reply.raw.writableFinished));
    const c = await run(req, (tx, uid) => readContext(tx, uid, b.day, b.window));
    if (!c.windows.length) throw new HttpError(409, 'no_hours');
    const payload = (await askForPlan(c).catch(noAnswer)) ?? planByRules(c);
    if (left) return reply; // cancelled while waiting: nothing is kept
    return run(req, async (tx) => {
      const row = await first(tx, 'select * from public.plan_store($1, $2)', [b.day, JSON.stringify(payload)]);
      return withTasks(tx, row as PlanRow);
    });
  });
  app.post('/api/plans/:id/approve', (req) => {
    const { id } = idParams.parse(req.params);
    const b = approveBody.parse(req.body);
    return run(req, async (tx, uid) => {
      // The same request again, after its answer was lost: the function returns without another change.
      const plan = (await first(tx, 'select * from public.ai_proposals where id = $1', [id])) as PlanRow;
      const tz = await readTimezone(tx, uid);
      if (plan.state === 'open') {
        if (isOld(plan)) throw new HttpError(409, 'plan_old');
        const day = plan.target_day;
        const { now, windows, calendar } = await readDay(tx, day, tz, plan.payload.window);
        const problems = planProblems({ day, items: b.items, tasks: await readOpenTasks(tx), calendar, windows, now });
        if (Object.keys(problems).length) throw new HttpError(409, 'plan_changed');
      }
      const items = b.items.map((i) => {
        const end = addMinutes(`${plan.target_day}T${i.start}`, i.minutes);
        return {
          id: i.taskId,
          version: i.version,
          scheduled_start: zonedToUtcIso(plan.target_day, i.start, tz),
          scheduled_end: zonedToUtcIso(end.slice(0, 10), end.slice(11), tz),
          duration_minutes: i.minutes,
        };
      });
      await tx.query('select public.plan_approve($1, $2, $3)', [id, JSON.stringify(items), b.operationId]);
      return { ok: true };
    });
  });
  app.post('/api/plans/:id/reject', (req) => {
    const { id } = idParams.parse(req.params);
    return run(req, async (tx) => {
      await tx.query('select public.plan_reject($1)', [id]);
      return { ok: true };
    });
  });

  /** One proposal each morning, asked for by the home screen. null: nothing to show. */
  app.post('/api/plans/morning', async (req) => {
    const c = await run(req, async (tx, uid) => {
      const tz = await readTimezone(tx, uid);
      const today = utcToZoned(new Date().toISOString(), tz).day;
      const { rows } = await tx.query<PlanRow>(`select * from public.ai_proposals where target_day = $1 and origin = 'morning'`, [today]);
      if (rows[0]) return { found: rows[0].state === 'open' && rows[0].payload ? await withTasks(tx, rows[0]) : null };
      if (dayPart(new Date(), tz) !== 'morning') return { found: null };
      const context = await readContext(tx, uid, today, null);
      const useful = context.morning && context.askAi && context.candidates.length > 0 && context.slots.length > 0;
      if (!useful || !(await first(tx, 'select public.morning_claim() as mine', [])).mine) return { found: null };
      return { context };
    });
    if (!c.context) return c.found;
    const payload = await askForPlan(c.context).catch(noAnswer);
    if (!payload) return null;
    return run(req, async (tx) => withTasks(tx, (await first(tx, 'select * from public.morning_store($1)', [JSON.stringify(payload)])) as PlanRow));
  });

  // ---- Steps ----
  app.post('/api/tasks/:id/steps/ask', async (req) => {
    const { id } = idParams.parse(req.params);
    const c = await run(req, async (tx, uid) => {
      if (!(await first(tx, 'select ai_enabled from public.preferences where user_id = $1', [uid])).ai_enabled) throw new HttpError(409, 'ai_off');
      const task = await first(tx, 'select title, description from public.tasks where id = $1 and deleted_at is null and parent_id is null', [id]);
      const existing = await tx.query<{ title: string }>('select title from public.tasks where parent_id = $1 and deleted_at is null', [id]);
      return { uid, task: task as { title: string; description: string | null }, existing: existing.rows.map((r) => r.title) };
    });
    const raw = await askAi(pool, c.uid, { instructions: stepsInstructions, schema: stepsOutput, input: stepsInput(c.task, c.existing) });
    const output = stepsOutputSchema.safeParse(raw);
    if (!output.success) throw new HttpError(502, 'ai_failed');
    const steps = checkSteps(output.data, c.existing);
    if (!steps.steps.length) throw new HttpError(502, 'ai_failed');
    return steps;
  });
  app.post('/api/tasks/:id/steps', (req) => {
    const { id } = idParams.parse(req.params);
    const b = stepsBody.parse(req.body);
    return run(req, async (tx) => {
      await tx.query('select public.task_add_steps($1, $2, $3, $4, $5)', [id, JSON.stringify(b.titles), b.minutes, b.expectedVersion, b.operationId]);
      return { ok: true };
    });
  });
}
