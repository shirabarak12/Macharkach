import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { addressFormSchema, displayNameSchema, newUserSchema, passwordSchema, themeSchema } from '../../shared/contracts';
import { availabilitySchema } from '../../shared/calendar';
import { ruleSchema, templateSchema } from '../../shared/recurrence';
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
/** What the list and the task screen show besides the task's own columns. */
const TASK_EXTRAS = `
  (select count(*) from public.tasks s where s.parent_id = t.id and s.deleted_at is null) as subtasks_total,
  (select count(*) from public.tasks s where s.parent_id = t.id and s.deleted_at is null and s.status = 'completed') as subtasks_done,
  exists (select 1 from public.recurrence_rules r where r.id = t.recurrence_id and r.stopped_at is null) as recurring`;
const recurrenceBody = z.strictObject({ rule: ruleSchema, template: templateSchema, operationId: z.uuid() });
const recurringBody = recurrenceBody.extend({ id: z.uuid().nullable(), expectedVersion: versionField.nullable() });
const futureBody = recurrenceBody.extend({ expectedVersion: versionField, ruleVersion: versionField });
const stopBody = z.strictObject({
  deleteThis: z.boolean(),
  ruleVersion: versionField,
  save: z.strictObject({ fields: z.record(z.string(), z.unknown()), expectedVersion: versionField, operationId: z.uuid() }).nullable(),
});
const rangeQuery = z.object({ from: z.iso.date(), to: z.iso.date() });
const eventDeleteBody = z.strictObject({ expectedVersion: versionField });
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
    return run(req, async (tx) => {
      await tx.query('select public.recurrence_catch_up()');
      const { rows } = await tx.query(
        `select t.*, ${TASK_EXTRAS}
         from public.search_tasks($1, $2, $3, $4, $5, $6, $7, $8, $9) t
         order by t.created_at desc, t.id desc`,
        [b.query, b.category, b.status, b.date, b.today, b.deleted, b.cursor?.created ?? null, b.cursor?.id ?? null, b.limit],
      );
      return rows;
    });
  });
  app.get('/api/tasks/:id', (req) => {
    const id = idParams.safeParse(req.params);
    if (!id.success) throw new HttpError(404, 'MK404');
    return run(req, (tx) => first(tx, `select t.*, ${TASK_EXTRAS} from public.tasks t where t.id = $1 and t.deleted_at is null`, [id.data.id]));
  });
  app.post('/api/tasks/save', (req) => {
    const b = saveBody.parse(req.body);
    return run(req, (tx) =>
      first(tx, 'select * from public.task_save($1, $2, $3, $4)', [b.id, JSON.stringify(b.fields), b.expectedVersion, b.operationId]),
    );
  });
  app.get('/api/tasks/:id/subtasks', (req) => {
    const { id } = idParams.parse(req.params);
    return run(
      req,
      async (tx) => (await tx.query('select * from public.tasks where parent_id = $1 and deleted_at is null order by created_at, id', [id])).rows,
    );
  });

  // ---- Recurring tasks ----
  app.get('/api/tasks/:id/recurrence', (req) => {
    const { id } = idParams.parse(req.params);
    return run(req, async (tx) => ({ rule: (await first(tx, 'select public.task_recurrence($1) as rule', [id])).rule }));
  });
  app.post('/api/tasks/recurring', (req) => {
    const b = recurringBody.parse(req.body);
    return run(req, (tx) =>
      first(tx, 'select * from public.recurrence_create($1, $2, $3, $4, $5)', [
        b.id, JSON.stringify(b.rule), JSON.stringify(b.template), b.expectedVersion, b.operationId,
      ]),
    );
  });
  app.post('/api/tasks/:id/recurrence/future', (req) => {
    const { id } = idParams.parse(req.params);
    const b = futureBody.parse(req.body);
    return run(req, (tx) =>
      first(tx, 'select * from public.recurrence_change_future($1, $2, $3, $4, $5, $6)', [
        id, JSON.stringify(b.rule), JSON.stringify(b.template), b.expectedVersion, b.ruleVersion, b.operationId,
      ]),
    );
  });
  // The changes on the screen and the end of the series are saved together or not at all.
  app.post('/api/tasks/:id/recurrence/stop', (req) => {
    const { id } = idParams.parse(req.params);
    const b = stopBody.parse(req.body);
    return run(req, async (tx) => {
      if (b.save) {
        await first(tx, 'select * from public.task_save($1, $2, $3, $4)', [id, JSON.stringify(b.save.fields), b.save.expectedVersion, b.save.operationId]);
      }
      await tx.query('select public.recurrence_stop($1, $2, $3)', [id, b.deleteThis, b.ruleVersion]);
      return { ok: true };
    });
  });

  // ---- Calendar ----
  /** Everything between two local days, both included. */
  app.get('/api/calendar', (req) => {
    const { from, to } = rangeQuery.parse(req.query);
    return run(req, async (tx, uid) => {
      await tx.query('select public.recurrence_catch_up()');
      const tz = (await first(tx, 'select timezone from public.preferences where user_id = $1', [uid])).timezone;
      const range = [from, to, tz];
      const events = await tx.query(
        `select * from public.calendar_events
         where (start_date <= $2::date and end_date >= $1::date)
           or (starts_at < (($2::date + 1)::timestamp at time zone $3) and ends_at > ($1::date::timestamp at time zone $3))
         order by coalesce(starts_at, start_date::timestamp at time zone $3), id`,
        range,
      );
      const tasks = await tx.query(
        `select t.*, ${TASK_EXTRAS} from public.tasks t
         where t.deleted_at is null and t.parent_id is null
           and (t.scheduled_date between $1::date and $2::date
             or (t.scheduled_start < (($2::date + 1)::timestamp at time zone $3)
               and coalesce(t.scheduled_end, t.scheduled_start + interval '30 minutes') > ($1::date::timestamp at time zone $3)))
         order by coalesce(t.scheduled_start, t.scheduled_date::timestamp at time zone $3), t.id`,
        range,
      );
      const planned = await tx.query('select * from public.recurrence_planned($1, $2)', [from, to]);
      return { events: events.rows, tasks: tasks.rows, planned: planned.rows };
    });
  });
  app.get('/api/events/:id', (req) => {
    const { id } = idParams.parse(req.params);
    return run(req, (tx) => first(tx, 'select * from public.calendar_events where id = $1', [id]));
  });
  app.post('/api/events/save', (req) => {
    const b = saveBody.parse(req.body);
    return run(req, (tx) =>
      first(tx, 'select * from public.event_save($1, $2, $3, $4)', [b.id, JSON.stringify(b.fields), b.expectedVersion, b.operationId]),
    );
  });
  app.post('/api/events/:id/delete', (req) => {
    const { id } = idParams.parse(req.params);
    const b = eventDeleteBody.parse(req.body);
    return run(req, async (tx) => {
      await tx.query('select public.event_delete($1, $2)', [id, b.expectedVersion]);
      return { ok: true };
    });
  });
  app.get('/api/availability', (req) =>
    run(
      req,
      async (tx) =>
        (
          await tx.query(
            `select weekday, kind, to_char(start_local, 'HH24:MI') as start, to_char(end_local, 'HH24:MI') as "end"
             from public.availability order by weekday, start_local`,
          )
        ).rows,
    ),
  );
  app.put('/api/availability', (req) => {
    const rows = availabilitySchema.parse(req.body);
    return run(req, async (tx) => {
      await tx.query('select public.availability_save($1)', [JSON.stringify(rows)]);
      return { ok: true };
    });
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
