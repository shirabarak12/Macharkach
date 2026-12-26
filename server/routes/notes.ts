import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { aiOutputSchema, checkSuggestions, DUMP_MAX, NOTE_MAX } from '../../shared/brain-dump';
import { utcToZoned } from '../../shared/zoned';
import { askAi } from '../ai/ask';
import { dumpInput, dumpInstructions, dumpOutput } from '../ai/brain-dump';
import { aiKey } from '../ai/config';
import type { Db } from '../db';
import { HttpError } from '../errors';
import { FailureLimiter } from '../rate-limit';
import { first, userRunner } from '../run';

const idParams = z.object({ id: z.uuid() });
const version = z.number().int().positive();
const cursor = z.object({ created: z.string().max(40), id: z.uuid() }).nullable();
const searchBody = z.strictObject({ query: z.string().max(200), deleted: z.boolean(), cursor, limit: z.number().int().min(1).max(100) });
const noteBody = z.strictObject({
  id: z.uuid().nullable(),
  body: z.string().trim().min(1).max(NOTE_MAX),
  expectedVersion: version.nullable(),
  operationId: z.uuid(),
});
const fields = z.record(z.string(), z.unknown());
const toTaskBody = z.strictObject({ fields, expectedVersion: version, operationId: z.uuid() });
const extractBody = z.strictObject({
  body: z.string().trim().min(1).max(DUMP_MAX),
  answers: z.array(z.strictObject({ question: z.string().max(200), answer: z.string().trim().min(1).max(500) })).max(12),
  replaces: z.uuid().nullable(),
});
const index = z.number().int().min(0).max(100);
const approveBody = z.strictObject({
  items: z
    .array(z.union([z.strictObject({ index, task: fields }), z.strictObject({ index, note: z.string().trim().min(1).max(NOTE_MAX) })]))
    .min(1)
    .max(100),
  operationId: z.uuid(),
});

/** Notes and "תעשה לי סדר" (PRD FR06). */
export function notesRoutes(app: FastifyInstance, pool: Db) {
  const run = userRunner(pool);

  // ---- Notes ----
  app.post('/api/notes/search', (req) => {
    const b = searchBody.parse(req.body);
    return run(
      req,
      async (tx) =>
        (
          await tx.query(
            `select * from public.notes
             where (case when $1 then deleted_at >= now() - interval '30 days' else deleted_at is null end)
               and position(lower($2) in lower(body)) > 0
               and ($3::timestamptz is null or (created_at, id) < ($3, $4::uuid))
             order by created_at desc, id desc limit $5`,
            [b.deleted, b.query.trim(), b.cursor?.created ?? null, b.cursor?.id ?? null, b.limit],
          )
        ).rows,
    );
  });
  app.post('/api/notes/save', (req) => {
    const b = noteBody.parse(req.body);
    return run(req, (tx) => first(tx, 'select * from public.note_save($1, $2, $3, $4)', [b.id, b.body, b.expectedVersion, b.operationId]));
  });
  app.post('/api/notes/:id/delete', (req) => {
    const { id } = idParams.parse(req.params);
    const { expectedVersion } = z.strictObject({ expectedVersion: version }).parse(req.body);
    return run(req, async (tx) => {
      await tx.query('select public.note_delete($1, $2)', [id, expectedVersion]);
      return { ok: true };
    });
  });
  app.post('/api/notes/:id/restore', (req) => {
    const { id } = idParams.parse(req.params);
    return run(req, async (tx) => {
      await tx.query('select public.note_restore($1)', [id]);
      return { ok: true };
    });
  });
  app.post('/api/notes/:id/task', (req) => {
    const { id } = idParams.parse(req.params);
    const b = toTaskBody.parse(req.body);
    return run(req, (tx) =>
      first(tx, 'select public.note_to_task($1, $2, $3, $4) as id', [id, JSON.stringify(b.fields), b.expectedVersion, b.operationId]),
    );
  });

  // ---- Brain dumps ----
  const calls = new FailureLimiter(15, 10 * 60_000); // counts every call, not only failures

  app.get('/api/ai/status', (req) =>
    run(req, async (tx, uid) => ({
      enabled: (await first(tx, 'select ai_enabled from public.preferences where user_id = $1', [uid])).ai_enabled,
      connected: aiKey() !== null,
    })),
  );
  app.post('/api/ai/extract', async (req, reply) => {
    const b = extractBody.parse(req.body);
    let left = false;
    reply.raw.on('close', () => (left = !reply.raw.writableFinished));
    // The AI answers outside a transaction, so no database connection waits for it.
    const c = await run(req, async (tx, uid) => {
      const p = await first(tx, 'select ai_enabled, timezone from public.preferences where user_id = $1', [uid]);
      if (!p.ai_enabled) throw new HttpError(409, 'ai_off');
      const categories = await tx.query<{ id: string; name: string }>('select id, name from public.categories where archived_at is null order by sort_order');
      const open = await tx.query<{ id: string; title: string }>(
        `select id, title from public.tasks where deleted_at is null and parent_id is null and status <> 'completed' order by created_at desc`,
      );
      return { uid, tz: String(p.timezone), categories: categories.rows, openTasks: open.rows };
    });
    if (calls.blocked(c.uid)) throw new HttpError(429, 'ai_busy');
    calls.fail(c.uid);

    const now = new Date();
    const { day: today, time } = utcToZoned(now.toISOString(), c.tz);
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: c.tz, weekday: 'long' }).format(now);
    const raw = await askAi(pool, c.uid, {
      instructions: dumpInstructions,
      schema: dumpOutput,
      input: dumpInput({ body: b.body, answers: b.answers, today, weekday, time, categories: c.categories.map((x) => x.name) }),
    });
    const output = aiOutputSchema.safeParse(raw);
    if (!output.success) throw new HttpError(502, 'ai_failed');
    const source = [b.body, ...b.answers.map((a) => a.answer)].join('\n');
    const suggestions = checkSuggestions(output.data, { source, today, categories: c.categories, openTasks: c.openTasks });
    if (left) return reply; // cancelled while waiting: nothing is kept
    return run(req, (tx) =>
      first(tx, 'select * from public.brain_dump_store($1, $2, $3, $4)', [b.body, JSON.stringify(b.answers), JSON.stringify(suggestions), b.replaces]),
    );
  });
  app.get('/api/brain-dumps', (req) =>
    run(
      req,
      async (tx) =>
        (
          await tx.query(
            `select id, left(body, 200) as body, cardinality(saved) as saved, jsonb_array_length(suggestions -> 'items') as total, created_at
             from public.brain_dumps order by created_at desc, id desc limit 50`,
          )
        ).rows,
    ),
  );
  app.get('/api/brain-dumps/:id', (req) => {
    const { id } = idParams.parse(req.params);
    return run(req, (tx) => first(tx, 'select * from public.brain_dumps where id = $1', [id]));
  });
  app.post('/api/brain-dumps/:id/approve', (req) => {
    const { id } = idParams.parse(req.params);
    const b = approveBody.parse(req.body);
    return run(req, (tx) => first(tx, 'select * from public.brain_dump_approve($1, $2, $3)', [id, JSON.stringify(b.items), b.operationId]));
  });
  app.delete('/api/brain-dumps/:id', (req) => {
    const { id } = idParams.parse(req.params);
    return run(req, async (tx) => {
      await tx.query('select public.brain_dump_delete($1)', [id]);
      return { ok: true };
    });
  });
  app.delete('/api/brain-dumps', (req) =>
    run(req, async (tx) => {
      await tx.query('select public.brain_dump_delete(null)');
      return { ok: true };
    }),
  );
}
