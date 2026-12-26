import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { addressFormSchema, displayNameSchema, newUserSchema, passwordSchema, themeSchema } from '../../shared/contracts';
import { asUser, type Db, type Tx } from '../db';
import { HttpError } from '../errors';
import { hashPassword } from '../password';
import { currentUser } from '../sessions';

const idParams = z.object({ id: z.uuid() });
const versionField = z.number().int().positive();

const profileBody = z.strictObject({
  display_name: displayNameSchema.nullable().optional(),
  onboarding_done: z.boolean().optional(),
});
const preferencesBody = z.strictObject({
  timezone: z.string().max(64).optional(),
  challenge: z.string().max(40).nullable().optional(),
  life_areas: z.array(z.string().max(40)).max(12).optional(),
  theme: themeSchema.optional(),
  address_form: addressFormSchema.nullable().optional(),
});
const categoryBody = z.strictObject({ name: z.string().max(200), color: z.string().max(40) });
const searchBody = z.strictObject({
  query: z.string().max(200).nullable(),
  category: z.uuid().nullable(),
  status: z.enum(['open', 'not_started', 'in_progress', 'completed']).nullable(),
  date: z.enum(['today', 'week', 'overdue', 'none']).nullable(),
  today: z.iso.date(),
  deleted: z.boolean(),
  cursor: z.object({ created: z.string().max(40), id: z.uuid() }).nullable(),
  limit: z.number().int().min(1).max(100),
});
const saveBody = z.strictObject({
  id: z.uuid().nullable(),
  fields: z.record(z.string(), z.unknown()),
  expectedVersion: versionField.nullable(),
  operationId: z.uuid(),
});
const completeBody = z.strictObject({ completed: z.boolean(), expectedVersion: versionField, operationId: z.uuid() });
const deleteBody = z.strictObject({ expectedVersion: versionField, operationId: z.uuid() });
const restoreBody = z.strictObject({ operationId: z.uuid() });

/** Column names come from the strict schemas above, values are always parameters. */
function setClause(values: Record<string, unknown>) {
  const entries = Object.entries(values).filter(([, v]) => v !== undefined);
  if (!entries.length) throw new HttpError(400, 'invalid_input');
  return { sql: entries.map(([k], i) => `${k} = $${i + 1}`).join(', '), params: entries.map(([, v]) => v) };
}

export function dataRoutes(app: FastifyInstance, pool: Db) {
  /** Every route below runs as the signed-in user, under Row Level Security. */
  const run = async <T>(req: FastifyRequest, fn: (tx: Tx, userId: string) => Promise<T>): Promise<T> => {
    const user = await currentUser(pool, req);
    if (!user) throw new HttpError(401, 'not_signed_in');
    return asUser(pool, user.id, (tx) => fn(tx, user.id));
  };
  const first = async (tx: Tx, sql: string, params: unknown[]) => {
    const { rows } = await tx.query(sql, params);
    if (!rows[0]) throw new HttpError(404, 'MK404');
    return rows[0] as Record<string, unknown>;
  };

  // ---- Profile and preferences ----
  app.get('/api/profile', (req) =>
    run(req, async (tx, uid) => ({
      profile: await first(tx, 'select * from public.profiles where id = $1', [uid]),
      preferences: await first(tx, 'select * from public.preferences where user_id = $1', [uid]),
    })),
  );
  // Name, onboarding and preferences are saved together or not at all.
  app.patch('/api/profile', (req) => {
    const body = z.strictObject({ profile: profileBody.optional(), preferences: preferencesBody.optional() }).parse(req.body);
    return run(req, async (tx, uid) => {
      if (body.preferences) {
        const s = setClause(body.preferences);
        await tx.query(`update public.preferences set ${s.sql} where user_id = $${s.params.length + 1}`, [...s.params, uid]);
      }
      if (body.profile) {
        const s = setClause(body.profile);
        await tx.query(`update public.profiles set ${s.sql} where id = $${s.params.length + 1}`, [...s.params, uid]);
      }
      return { ok: true };
    });
  });
  app.post('/api/profile/accept-terms', (req) => {
    const b = z.strictObject({ terms: z.string().min(1).max(32), privacy: z.string().min(1).max(32), adult: z.literal(true) }).parse(req.body);
    return run(req, (tx) => first(tx, 'select * from public.accept_terms($1, $2, $3)', [b.terms, b.privacy, b.adult]));
  });

  app.get('/api/inspiration', (req) =>
    run(req, async (tx) => (await tx.query('select id, text, sort_order from public.inspiration_messages where active order by sort_order')).rows),
  );

  // ---- Categories ----
  app.get('/api/categories', (req) =>
    run(req, async (tx) => (await tx.query('select * from public.categories where archived_at is null order by sort_order, created_at')).rows),
  );
  app.post('/api/categories', async (req, reply) => {
    const b = categoryBody.parse(req.body);
    const row = await run(req, (tx) =>
      first(tx, 'insert into public.categories (name, color) values (btrim($1), $2) returning id', [b.name, b.color]),
    );
    return reply.status(201).send(row);
  });
  app.patch('/api/categories/:id', (req) => {
    const { id } = idParams.parse(req.params);
    const b = categoryBody.parse(req.body);
    return run(req, (tx) =>
      first(tx, 'update public.categories set name = btrim($1), color = $2 where id = $3 returning id', [b.name, b.color, id]),
    );
  });
  app.delete('/api/categories/:id', (req) => {
    const { id } = idParams.parse(req.params);
    return run(req, (tx) => first(tx, 'select public.category_delete($1) as moved', [id]));
  });

  // ---- Tasks: writes only through the SQL functions (expected version + operation id) ----
  app.post('/api/tasks/search', (req) => {
    const b = searchBody.parse(req.body);
    return run(
      req,
      async (tx) =>
        (
          await tx.query('select * from public.search_tasks($1, $2, $3, $4, $5, $6, $7, $8, $9)', [
            b.query,
            b.category,
            b.status,
            b.date,
            b.today,
            b.deleted,
            b.cursor?.created ?? null,
            b.cursor?.id ?? null,
            b.limit,
          ])
        ).rows,
    );
  });
  app.get('/api/tasks/:id', (req) => {
    const id = idParams.safeParse(req.params);
    if (!id.success) throw new HttpError(404, 'MK404');
    return run(req, (tx) => first(tx, 'select * from public.tasks where id = $1 and deleted_at is null', [id.data.id]));
  });
  app.post('/api/tasks/save', (req) => {
    const b = saveBody.parse(req.body);
    return run(req, (tx) =>
      first(tx, 'select * from public.task_save($1, $2, $3, $4)', [b.id, JSON.stringify(b.fields), b.expectedVersion, b.operationId]),
    );
  });
  app.post('/api/tasks/:id/complete', (req) => {
    const { id } = idParams.parse(req.params);
    const b = completeBody.parse(req.body);
    return run(req, (tx) =>
      first(tx, 'select * from public.task_complete($1, $2, $3, $4)', [id, b.completed, b.expectedVersion, b.operationId]),
    );
  });
  app.post('/api/tasks/:id/delete', (req) => {
    const { id } = idParams.parse(req.params);
    const b = deleteBody.parse(req.body);
    return run(req, (tx) => first(tx, 'select * from public.task_delete($1, $2, $3)', [id, b.expectedVersion, b.operationId]));
  });
  app.post('/api/tasks/:id/restore', (req) => {
    const { id } = idParams.parse(req.params);
    const b = restoreBody.parse(req.body);
    return run(req, (tx) => first(tx, 'select * from public.task_restore($1, $2)', [id, b.operationId]));
  });

  // ---- Administration: each SQL function checks the role itself (PRD FR18) ----
  app.get('/api/admin/users', (req) => run(req, async (tx) => (await tx.query('select * from public.admin_list_users()')).rows));
  app.post('/api/admin/users', async (req, reply) => {
    const b = newUserSchema.parse(req.body);
    const hash = await hashPassword(b.password);
    const row = await run(req, (tx) => first(tx, 'select public.admin_create_user($1, $2, $3) as id', [b.email, hash, b.name]));
    return reply.status(201).send(row);
  });
  app.post('/api/admin/users/:id/block', (req) => {
    const { id } = idParams.parse(req.params);
    const { blocked } = z.strictObject({ blocked: z.boolean() }).parse(req.body);
    return run(req, async (tx) => {
      await tx.query('select public.admin_set_blocked($1, $2)', [id, blocked]);
      return { ok: true };
    });
  });
  app.post('/api/admin/users/:id/password', async (req) => {
    const { id } = idParams.parse(req.params);
    const { password } = z.strictObject({ password: passwordSchema }).parse(req.body);
    const hash = await hashPassword(password);
    return run(req, async (tx) => {
      await tx.query('select public.admin_reset_password($1, $2)', [id, hash]);
      return { ok: true };
    });
  });
}
