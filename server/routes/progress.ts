import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  buckets, byCategory, checkSummary, periodRange, periodSchema, ruleSummary, streakOf, summaryOutputSchema, weekFacts,
  type Period, type PlannedTask, type Progress, type Summary,
} from '../../shared/progress';
import type { Reminder } from '../../shared/reminders';
import { utcToZoned } from '../../shared/zoned';
import { askAi } from '../ai/ask';
import { aiKey } from '../ai/config';
import { summaryInstructions, summaryOutput } from '../ai/progress';
import { readTimezone } from '../calendar';
import type { Db, Tx } from '../db';
import { HttpError } from '../errors';
import { first, userRunner } from '../run';

const query = z.object({ period: periodSchema });
const weekBody = z.strictObject({ period: z.enum(['week', 'last']) });

/** Progress, the weekly summary and the reminder (PRD FR11, FR14). */
export function progressRoutes(app: FastifyInstance, pool: Db) {
  const run = userRunner(pool);

  const readProgress = async (tx: Tx, uid: string, period: Period): Promise<{ progress: Progress; today: string }> => {
    await tx.query('select public.recurrence_catch_up()');
    const today = utcToZoned(new Date().toISOString(), await readTimezone(tx, uid)).day;
    const { from, to } = periodRange(period, today);
    const tasks = (await tx.query<PlannedTask>('select * from public.progress_tasks($1, $2)', [from, to])).rows;
    const categories = (await tx.query<{ id: string; name: string; color: string }>('select id, name, color from public.categories')).rows;
    const postponed = (await tx.query<Progress['postponed'][number]>('select * from public.progress_postponed($1, $2)', [from, to])).rows;
    const days = (await tx.query<{ day: string }>('select day from public.active_days')).rows.map((r) => r.day);
    const saved = (await tx.query<{ payload: Summary; created_at: string }>('select payload, created_at from public.weekly_summaries where week_start = $1', [from])).rows[0];
    return {
      today,
      progress: {
        from, to, postponed,
        total: tasks.length,
        done: tasks.filter((t) => t.done).length,
        buckets: buckets(period, from, tasks),
        categories: byCategory(tasks, categories),
        streak: streakOf(days, today),
        summary: saved && period !== 'month' ? { ...saved.payload, created_at: saved.created_at } : null,
      },
    };
  };

  app.get('/api/progress', (req) => {
    const { period } = query.parse(req.query);
    return run(req, async (tx, uid) => (await readProgress(tx, uid, period)).progress);
  });

  app.post('/api/progress/summary', async (req) => {
    const { period } = weekBody.parse(req.body);
    const c = await run(req, async (tx, uid) => ({
      ...(await readProgress(tx, uid, period)),
      uid,
      ai: (await first(tx, 'select ai_enabled from public.preferences where user_id = $1', [uid])).ai_enabled === true && aiKey() !== null,
    }));
    if (!c.progress.total) throw new HttpError(409, 'no_data');
    const facts = weekFacts(c.progress, c.today);
    let summary: Summary | null = null;
    if (c.ai) {
      const raw = await askAi(pool, c.uid, { instructions: summaryInstructions, schema: summaryOutput, input: JSON.stringify(facts) }).catch((err: unknown) => {
        if (err instanceof HttpError && err.code.startsWith('ai_')) return null;
        throw err;
      });
      const output = summaryOutputSchema.safeParse(raw);
      summary = output.success ? checkSummary(output.data, facts) : null;
    }
    // No AI, no budget or a bad answer: the same facts in fixed sentences.
    summary ??= ruleSummary(facts);
    return run(req, async (tx) => {
      await tx.query('select public.summary_store($1, $2)', [c.progress.from, JSON.stringify(summary)]);
      return { ok: true };
    });
  });
  app.post('/api/progress/summary/delete', (req) => {
    const { week } = z.strictObject({ week: z.iso.date() }).parse(req.body);
    return run(req, async (tx) => {
      await tx.query('select public.summary_delete($1)', [week]);
      return { ok: true };
    });
  });

  // ---- The reminder ----
  app.get('/api/reminders', (req) =>
    run(req, async (tx) => {
      await tx.query('select public.recurrence_catch_up()');
      return { now: new Date().toISOString(), items: (await tx.query<Reminder>('select * from public.reminders_next()')).rows };
    }),
  );
  app.post('/api/reminders/claim', (req) => {
    const b = z.strictObject({ kind: z.enum(['task', 'event']), id: z.uuid() }).parse(req.body);
    return run(req, (tx) => first(tx, 'select public.reminder_claim($1, $2) as show', [b.kind, b.id]));
  });
}
