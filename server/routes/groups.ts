import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { groupNameSchema, listNameSchema, sharedFormSchema, type GroupDetails, type GroupSummary, type HomeShared, type ShownReminder, type Update } from '../../shared/groups';
import type { Db, Tx } from '../db';
import { HttpError } from '../errors';
import type { Live } from '../live';
import { SECURITY_HEADERS } from '../online';
import { first, userRunner } from '../run';
import { currentUser } from '../sessions';

const idParams = z.object({ id: z.uuid() });
const version = z.number().int().positive();
const token = z.string().regex(/^[\w-]{43}$/);
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const ok = { ok: true };

const TASK = `s.id, s.group_id, s.list_id, s.title, s.description, s.due_date, s.assignee_id, s.assignment, s.assigned_by,
  s.completed_at, s.completed_by, s.version,
  (select t.id from public.tasks t where t.shared_task_id = s.id and t.deleted_at is null) as my_copy`;

/** Groups and shared tasks (PRD FR10). Row Level Security shows members only their own groups. */
export function groupRoutes(app: FastifyInstance, pool: Db, live: Live | null) {
  const run = userRunner(pool);
  /** A route that only calls one of the SQL functions. */
  const act = (sql: string, params: (body: unknown, id: string) => unknown[]) => (req: { params: unknown; body: unknown } & Parameters<typeof run>[0]) => {
    const { id } = idParams.parse(req.params);
    const values = params(req.body ?? {}, id);
    return run(req, async (tx) => {
      await tx.query(sql, values);
      return ok;
    });
  };
  const people = async (tx: Tx) => (await tx.query<{ group_id: string; user_id: string; name: string | null }>('select * from public.group_people()')).rows;

  /** One open line per browser tab. Without a server that is always on, the browser asks again by itself instead. */
  app.get('/api/live', async (req, reply) => {
    const user = await currentUser(pool, req);
    if (!user) throw new HttpError(401, 'not_signed_in');
    if (!live) return reply.status(204).send();
    reply.hijack();
    reply.raw.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    live.add(user.id, reply.raw);
  });

  /** Changes whenever something in my groups does. For the version on the internet, which has no open line. */
  app.get('/api/live/stamp', (req) =>
    run(req, (tx) =>
      first(
        tx,
        `select md5(concat(
           (select string_agg(g.id::text || g.name, ',' order by g.id) from public.groups g),
           (select string_agg(m.group_id::text || m.user_id, ',' order by m.group_id, m.user_id) from public.group_members m),
           (select string_agg(l.id::text || l.name, ',' order by l.id) from public.group_lists l),
           (select string_agg(i.id::text || coalesce(i.used_at::text, ''), ',' order by i.id) from public.group_invites i),
           (select string_agg(s.id::text || s.version, ',' order by s.id) from public.shared_tasks s))) as stamp`,
        [],
      ),
    ),
  );

  // ---- Groups ----
  app.get('/api/groups', (req) =>
    run(req, async (tx, uid): Promise<GroupSummary[]> => {
      const { rows } = await tx.query<GroupSummary>(
        `select g.id, g.name,
           (select count(*) from public.group_members m where m.group_id = g.id) as members,
           (select count(*) from public.shared_tasks s where s.group_id = g.id and s.deleted_at is null and s.completed_at is null) as open_tasks,
           (select count(*) from public.shared_tasks s where s.group_id = g.id and s.deleted_at is null and s.completed_at is null
              and s.assignee_id = $1 and s.assignment = 'pending') as waiting
         from public.groups g order by g.created_at, g.id`,
        [uid],
      );
      return rows;
    }),
  );
  app.post('/api/groups', async (req, reply) => {
    const b = z.strictObject({ name: groupNameSchema, operationId: z.uuid() }).parse(req.body);
    return reply.status(201).send(await run(req, (tx) => first(tx, 'select public.group_create($1, $2) as id', [b.name, b.operationId])));
  });
  app.get('/api/groups/:id', (req) => {
    const id = idParams.safeParse(req.params);
    if (!id.success) throw new HttpError(404, 'MK404');
    return run(req, async (tx): Promise<GroupDetails> => {
      const group = await first(tx, 'select id, name from public.groups where id = $1', [id.data.id]);
      const all = async <T extends object>(sql: string) => (await tx.query<T>(sql, [id.data.id])).rows;
      return {
        id: String(group.id),
        name: String(group.name),
        people: (await people(tx)).filter((p) => p.group_id === id.data.id).map((p) => ({ id: p.user_id, name: p.name })),
        lists: await all('select id, name from public.group_lists where group_id = $1 order by created_at, id'),
        tasks: await all(`select ${TASK} from public.shared_tasks s where s.group_id = $1 and s.deleted_at is null order by s.created_at, s.id`),
        deleted: await all(
          `select s.id, s.title from public.shared_tasks s
           where s.group_id = $1 and s.deleted_at > now() - interval '30 days' order by s.deleted_at desc, s.id limit 50`,
        ),
        invites: await all('select id, created_by, expires_at from public.group_invites where group_id = $1 and used_at is null and expires_at > now() order by created_at'),
      };
    });
  });
  app.post('/api/groups/:id/rename', act('select public.group_rename($1, $2)', (b, id) => [id, z.strictObject({ name: groupNameSchema }).parse(b).name]));
  app.post('/api/groups/:id/leave', act('select public.group_leave($1)', (_, id) => [id]));
  app.post('/api/groups/:id/lists', act('select public.list_save(null, $1, $2)', (b, id) => [id, z.strictObject({ name: listNameSchema }).parse(b).name]));
  app.post('/api/groups/:id/lists/rename', act('select public.list_save($1, $2, $3)', (b, id) => {
    const { listId, name } = z.strictObject({ listId: z.uuid(), name: listNameSchema }).parse(b);
    return [listId, id, name];
  }));
  app.post('/api/lists/:id/delete', act('select public.list_delete($1)', (_, id) => [id]));

  // ---- Invitations: the secret part of the link is shown once and only its hash is stored ----
  app.post('/api/groups/:id/invites', (req) => {
    const { id } = idParams.parse(req.params);
    const secret = randomBytes(32).toString('base64url');
    return run(req, async (tx) => {
      await tx.query('select public.invite_create($1, $2)', [id, hash(secret)]);
      return { token: secret };
    });
  });
  app.post('/api/invites/:id/cancel', act('select public.invite_cancel($1)', (_, id) => [id]));
  app.post('/api/invites/look', (req) => {
    const t = z.strictObject({ token }).safeParse(req.body);
    if (!t.success) throw new HttpError(404, 'MK404');
    return run(req, async (tx) => (await first(tx, 'select public.invite_look($1) as invite', [hash(t.data.token)])).invite);
  });
  app.post('/api/invites/accept', (req) => {
    const t = z.strictObject({ token }).parse(req.body);
    return run(req, (tx) => first(tx, 'select public.invite_accept($1) as id', [hash(t.token)]));
  });

  // ---- Shared tasks ----
  app.post('/api/shared/save', (req) => {
    const b = z.strictObject({ id: z.uuid().nullable(), fields: sharedFormSchema, assignee: z.uuid().nullable().optional(), version: version.nullable(), operationId: z.uuid() }).parse(req.body);
    const { listId, title, description, dueDate } = b.fields;
    const fields = { list_id: listId, title, description, due_date: dueDate || null };
    // The details and the person are saved together or not at all.
    return run(req, async (tx) => {
      const { id } = await first(tx, 'select public.shared_save($1, $2, $3, $4) as id', [b.id, JSON.stringify(fields), b.version, b.operationId]);
      if (b.assignee !== undefined) await tx.query('select public.shared_assign(id, $2, version) from public.shared_tasks where id = $1', [id, b.assignee]);
      return { id };
    });
  });
  app.post('/api/shared/:id/assign', act('select public.shared_assign($1, $2, $3)', (b, id) => {
    const x = z.strictObject({ to: z.uuid().nullable(), version }).parse(b);
    return [id, x.to, x.version];
  }));
  app.post('/api/shared/:id/answer', act('select public.shared_answer($1, $2, $3)', (b, id) => {
    const x = z.strictObject({ accept: z.boolean(), version }).parse(b);
    return [id, x.accept, x.version];
  }));
  app.post('/api/shared/:id/complete', act('select public.shared_complete($1, $2, $3)', (b, id) => {
    const x = z.strictObject({ done: z.boolean(), version }).parse(b);
    return [id, x.done, x.version];
  }));
  app.post('/api/shared/:id/delete', act('select public.shared_delete($1, $2)', (b, id) => [id, z.strictObject({ version }).parse(b).version]));
  app.post('/api/shared/:id/restore', act('select public.shared_restore($1)', (_, id) => [id]));

  /** The home screen: what waits for my answer, and what I took. */
  app.get('/api/shared/mine', (req) =>
    run(req, async (tx, uid): Promise<HomeShared[]> => {
      const names = new Map((await people(tx)).map((p) => [`${p.group_id}:${p.user_id}`, p.name]));
      const { rows } = await tx.query<Omit<HomeShared, 'from'> & { assigned_by: string | null }>(
        `select ${TASK}, g.name as group_name from public.shared_tasks s join public.groups g on g.id = s.group_id
         where s.assignee_id = $1 and s.deleted_at is null and s.completed_at is null
         order by s.assignment desc, s.due_date nulls last, s.created_at limit 50`,
        [uid],
      );
      return rows.map((r) => ({ ...r, from: names.get(`${r.group_id}:${r.assigned_by}`) ?? null }));
    }),
  );

  // ---- Updates inside the app (PRD FR11) ----
  app.get('/api/updates', (req) =>
    run(req, async (tx, uid): Promise<Array<Update | ShownReminder>> => {
      const names = new Map((await people(tx)).map((p) => [`${p.group_id}:${p.user_id}`, p.name]));
      const { rows } = await tx.query<Omit<Update, 'actor' | 'moved'> & { actor_id: string | null; actor_name: string | null; moved: number; moved_to: string | null }>(
        `select u.id, u.kind, u.created_at, u.read_at, u.actor_id, u.actor_name, u.moved, u.moved_to, coalesce(s.title, g.name) as title, g.id as group_id, g.name as group_name
         from public.updates u left join public.shared_tasks s on s.id = u.shared_task_id join public.groups g on g.id = coalesce(u.group_id, s.group_id)
         where s.deleted_at is null order by u.created_at desc, u.id limit 50`,
      );
      const reminders = await tx.query<ShownReminder>(
        `select r.id, 'reminder' as kind, coalesce(t.title, e.title) as title, r.starts_at, r.shown_at as created_at, r.shown_at as read_at,
           jsonb_build_object('kind', case when r.task_id is null then 'event' else 'task' end, 'id', coalesce(r.task_id, r.event_id)) as item
         from public.reminders r left join public.tasks t on t.id = r.task_id left join public.calendar_events e on e.id = r.event_id
         where t.deleted_at is null order by r.shown_at desc, r.id limit 50`,
      );
      const updates = rows.map(({ actor_id, actor_name, moved, moved_to, ...r }) => ({
        ...r,
        actor: actor_name ?? names.get(`${r.group_id}:${actor_id}`) ?? null,
        ...(moved > 0 && { moved: { count: moved, toMe: moved_to === uid, name: names.get(`${r.group_id}:${moved_to}`) ?? null } }),
      }));
      return [...updates, ...reminders.rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 50);
    }),
  );
  app.post('/api/updates/read', (req) =>
    run(req, async (tx) => {
      await tx.query('select public.updates_read()');
      return ok;
    }),
  );
}
