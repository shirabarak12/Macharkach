-- M2: personal tasks, categories, task history.
-- Sources: PRD FR02, FR03, FR04; architecture.md §6, §6.1, §7, §8, §9.
-- Writes to tasks go only through the RPCs below (expected version + operation id).

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- categories
-- ---------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  color text not null default 'lavender' check (color in ('pistachio', 'lavender', 'butter', 'pink', 'blue')),
  icon text check (icon is null or char_length(icon) <= 40),
  is_default_general boolean not null default false,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1
);

create unique index categories_name_per_user on public.categories (user_id, lower(btrim(name))) where archived_at is null;
create unique index categories_one_general on public.categories (user_id) where is_default_general;
create index categories_user on public.categories (user_id) where archived_at is null;

create trigger categories_touch before update on public.categories
  for each row execute function public.touch_row();

-- The 12 default categories of PRD FR03. "כללי" is the target when a category is deleted.
create or replace function public.create_default_categories(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.categories (user_id, name, color, sort_order, is_default_general)
  select p_user, d.name, d.color, d.ord, d.name = 'כללי'
  from (values
    (1, 'עבודה וקריירה', 'blue'),
    (2, 'בית ומשק בית', 'butter'),
    (3, 'לימודים והתפתחות מקצועית', 'lavender'),
    (4, 'זוגיות', 'pink'),
    (5, 'משפחה וחברים', 'pink'),
    (6, 'בריאות וכושר', 'pistachio'),
    (7, 'כספים ותשלומים', 'butter'),
    (8, 'קניות וסידורים', 'blue'),
    (9, 'פנאי ותחביבים', 'pistachio'),
    (10, 'זמן לעצמי', 'lavender'),
    (11, 'התפתחות אישית', 'pistachio'),
    (12, 'כללי', 'lavender')
  ) as d(ord, name, color)
  on conflict do nothing;
$$;
revoke all on function public.create_default_categories(uuid) from public, anon, authenticated;

-- New users get the defaults at sign-up; existing users are back-filled once.
create or replace function public.handle_new_user_categories()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.create_default_categories(new.id);
  return new;
end;
$$;
revoke all on function public.handle_new_user_categories() from public, anon, authenticated;

create trigger on_auth_user_created_categories
  after insert on auth.users
  for each row execute function public.handle_new_user_categories();

select public.create_default_categories(id) from auth.users;

-- ---------------------------------------------------------------------------
-- tasks (personal; shared-list fields arrive in M9)
-- ---------------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200 and title = btrim(title)),
  description text check (description is null or char_length(description) <= 5000),
  category_id uuid references public.categories (id) on delete set null,
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'completed')),
  urgency smallint check (urgency between 1 and 3),
  importance smallint check (importance between 1 and 3),
  due_date date,
  due_at timestamptz,
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  duration_minutes integer check (duration_minutes is null or duration_minutes between 1 and 10080),
  timezone text check (timezone is null or public.is_valid_timezone(timezone)),
  completed_at timestamptz,
  deleted_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1,
  constraint tasks_one_due check (due_date is null or due_at is null),
  constraint tasks_schedule_order check (scheduled_end is null or (scheduled_start is not null and scheduled_end > scheduled_start)),
  constraint tasks_completed_consistent check ((status = 'completed') = (completed_at is not null))
);

create index tasks_owner_status_sched on public.tasks (owner_id, status, scheduled_start) where deleted_at is null;
create index tasks_owner_due_at on public.tasks (owner_id, due_at) where deleted_at is null;
create index tasks_owner_due_date on public.tasks (owner_id, due_date) where deleted_at is null;
create index tasks_owner_created on public.tasks (owner_id, created_at desc, id desc);
create index tasks_category on public.tasks (category_id);

create trigger tasks_touch before update on public.tasks
  for each row execute function public.touch_row();

-- ---------------------------------------------------------------------------
-- task_history (planning events; no task text)
-- ---------------------------------------------------------------------------
create table public.task_history (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references public.tasks (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  event_type text not null check (event_type in ('created', 'updated', 'rescheduled', 'completed', 'reopened', 'deleted', 'restored')),
  old_schedule jsonb,
  new_schedule jsonb,
  local_day date not null,
  operation_id uuid,
  reversed_at timestamptz,
  created_at timestamptz not null default now()
);
create index task_history_actor_day on public.task_history (actor_id, local_day);
create index task_history_task on public.task_history (task_id);

-- ---------------------------------------------------------------------------
-- private.idempotency: the same operation id is applied once.
-- ---------------------------------------------------------------------------
create table private.idempotency (
  user_id uuid not null,
  operation_id uuid not null,
  action text not null,
  payload_hash text not null,
  result_ref uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  primary key (user_id, operation_id)
);

-- Returns the stored result id when this operation already ran; raises if the id is reused for another payload.
create or replace function private.idempotency_check(p_user uuid, p_op uuid, p_action text, p_payload jsonb)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_hash text := md5(p_action || ':' || coalesce(p_payload::text, ''));
  v_row private.idempotency;
begin
  if p_op is null then
    raise exception 'operation id required' using errcode = 'MK400';
  end if;
  select * into v_row from private.idempotency where user_id = p_user and operation_id = p_op;
  if found then
    if v_row.action <> p_action or v_row.payload_hash <> v_hash then
      raise exception 'operation id reused with a different request' using errcode = 'MK422';
    end if;
    return coalesce(v_row.result_ref, '00000000-0000-0000-0000-000000000000'::uuid);
  end if;
  return null;
end;
$$;

create or replace function private.idempotency_store(p_user uuid, p_op uuid, p_action text, p_payload jsonb, p_result uuid)
returns void
language sql
set search_path = ''
as $$
  insert into private.idempotency (user_id, operation_id, action, payload_hash, result_ref)
  values (p_user, p_op, p_action, md5(p_action || ':' || coalesce(p_payload::text, '')), p_result);
$$;

create or replace function private.user_local_day(p_user uuid)
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone coalesce((select timezone from public.preferences where user_id = p_user), 'Asia/Jerusalem'))::date;
$$;

create or replace function private.schedule_of(t public.tasks)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'due_date', t.due_date, 'due_at', t.due_at,
    'scheduled_start', t.scheduled_start, 'scheduled_end', t.scheduled_end
  );
$$;

-- Locks the caller's task and checks ownership and version.
create or replace function private.lock_own_task(p_id uuid, p_user uuid, p_expected bigint, p_allow_deleted boolean)
returns public.tasks
language plpgsql
set search_path = ''
as $$
declare
  v public.tasks;
begin
  select * into v from public.tasks where id = p_id for update;
  -- Another user's task looks exactly like a missing one (no disclosure).
  if not found or v.owner_id <> p_user then
    raise exception 'task not found' using errcode = 'MK404';
  end if;
  if v.deleted_at is not null and not p_allow_deleted then
    raise exception 'task not found' using errcode = 'MK404';
  end if;
  if p_expected is not null and v.version <> p_expected then
    raise exception 'task changed elsewhere' using errcode = 'MK409', detail = v.version::text;
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- task_save: create (p_id null) or update with expected version.
-- p_fields holds the full set of editable fields.
-- ---------------------------------------------------------------------------
create or replace function public.task_save(p_id uuid, p_fields jsonb, p_expected_version bigint, p_operation_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_done uuid;
  v_old public.tasks;
  v_new public.tasks;
  v_status text := coalesce(p_fields ->> 'status', 'not_started');
  v_category uuid := nullif(p_fields ->> 'category_id', '')::uuid;
  v_event text;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;

  v_done := private.idempotency_check(v_uid, p_operation_id, 'task_save',
    jsonb_build_object('id', p_id, 'fields', p_fields, 'v', p_expected_version));
  if v_done is not null then
    select * into v_new from public.tasks where id = v_done and owner_id = v_uid;
    return v_new;
  end if;

  if v_category is not null and not exists (
    select 1 from public.categories where id = v_category and user_id = v_uid and archived_at is null
  ) then
    raise exception 'category not found' using errcode = 'MK404';
  end if;

  if p_id is null then
    insert into public.tasks (
      owner_id, created_by, title, description, category_id, status, urgency, importance,
      due_date, due_at, scheduled_start, scheduled_end, duration_minutes, timezone, completed_at
    ) values (
      v_uid, v_uid,
      btrim(coalesce(p_fields ->> 'title', '')),
      nullif(btrim(coalesce(p_fields ->> 'description', '')), ''),
      v_category, v_status,
      (p_fields ->> 'urgency')::smallint, (p_fields ->> 'importance')::smallint,
      (p_fields ->> 'due_date')::date, (p_fields ->> 'due_at')::timestamptz,
      (p_fields ->> 'scheduled_start')::timestamptz, (p_fields ->> 'scheduled_end')::timestamptz,
      (p_fields ->> 'duration_minutes')::integer, p_fields ->> 'timezone',
      case when v_status = 'completed' then now() end
    ) returning * into v_new;
    v_event := 'created';
    insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day, operation_id)
    values (v_new.id, v_uid, v_event, null, private.schedule_of(v_new), private.user_local_day(v_uid), p_operation_id);
  else
    if p_expected_version is null then
      raise exception 'expected version required' using errcode = 'MK400';
    end if;
    v_old := private.lock_own_task(p_id, v_uid, p_expected_version, false);
    update public.tasks set
      title = btrim(coalesce(p_fields ->> 'title', '')),
      description = nullif(btrim(coalesce(p_fields ->> 'description', '')), ''),
      category_id = v_category,
      status = v_status,
      urgency = (p_fields ->> 'urgency')::smallint,
      importance = (p_fields ->> 'importance')::smallint,
      due_date = (p_fields ->> 'due_date')::date,
      due_at = (p_fields ->> 'due_at')::timestamptz,
      scheduled_start = (p_fields ->> 'scheduled_start')::timestamptz,
      scheduled_end = (p_fields ->> 'scheduled_end')::timestamptz,
      duration_minutes = (p_fields ->> 'duration_minutes')::integer,
      timezone = p_fields ->> 'timezone',
      completed_at = case
        when v_status = 'completed' then coalesce(v_old.completed_at, now())
        else null end
    where id = p_id
    returning * into v_new;
    v_event := case
      when private.schedule_of(v_old) is distinct from private.schedule_of(v_new) then 'rescheduled'
      when v_old.status <> 'completed' and v_new.status = 'completed' then 'completed'
      when v_old.status = 'completed' and v_new.status <> 'completed' then 'reopened'
      else 'updated' end;
    insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day, operation_id)
    values (v_new.id, v_uid, v_event, private.schedule_of(v_old), private.schedule_of(v_new), private.user_local_day(v_uid), p_operation_id);
  end if;

  perform private.idempotency_store(v_uid, p_operation_id, 'task_save',
    jsonb_build_object('id', p_id, 'fields', p_fields, 'v', p_expected_version), v_new.id);
  return v_new;
end;
$$;

-- task_complete: mark done / not done.
create or replace function public.task_complete(p_id uuid, p_completed boolean, p_expected_version bigint, p_operation_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_done uuid;
  v_old public.tasks;
  v_new public.tasks;
  v_payload jsonb := jsonb_build_object('id', p_id, 'completed', p_completed, 'v', p_expected_version);
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'task_complete', v_payload);
  if v_done is not null then
    select * into v_new from public.tasks where id = v_done and owner_id = v_uid;
    return v_new;
  end if;
  v_old := private.lock_own_task(p_id, v_uid, p_expected_version, false);
  update public.tasks set
    status = case when p_completed then 'completed' when v_old.status = 'completed' then 'not_started' else v_old.status end,
    completed_at = case when p_completed then coalesce(v_old.completed_at, now()) else null end
  where id = p_id returning * into v_new;
  if v_old.status is distinct from v_new.status then
    insert into public.task_history (task_id, actor_id, event_type, local_day, operation_id)
    values (p_id, v_uid, case when p_completed then 'completed' else 'reopened' end, private.user_local_day(v_uid), p_operation_id);
  end if;
  perform private.idempotency_store(v_uid, p_operation_id, 'task_complete', v_payload, p_id);
  return v_new;
end;
$$;

-- task_delete: soft delete (recycle bin for 30 days).
create or replace function public.task_delete(p_id uuid, p_expected_version bigint, p_operation_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_done uuid;
  v_new public.tasks;
  v_payload jsonb := jsonb_build_object('id', p_id, 'v', p_expected_version);
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'task_delete', v_payload);
  if v_done is not null then
    select * into v_new from public.tasks where id = v_done and owner_id = v_uid;
    return v_new;
  end if;
  perform private.lock_own_task(p_id, v_uid, p_expected_version, false);
  update public.tasks set deleted_at = now() where id = p_id returning * into v_new;
  insert into public.task_history (task_id, actor_id, event_type, local_day, operation_id)
  values (p_id, v_uid, 'deleted', private.user_local_day(v_uid), p_operation_id);
  perform private.idempotency_store(v_uid, p_operation_id, 'task_delete', v_payload, p_id);
  return v_new;
end;
$$;

-- task_restore: brings back the same row (never a copy) within 30 days.
create or replace function public.task_restore(p_id uuid, p_operation_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_done uuid;
  v_old public.tasks;
  v_new public.tasks;
  v_payload jsonb := jsonb_build_object('id', p_id);
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'task_restore', v_payload);
  if v_done is not null then
    select * into v_new from public.tasks where id = v_done and owner_id = v_uid;
    return v_new;
  end if;
  v_old := private.lock_own_task(p_id, v_uid, null, true);
  if v_old.deleted_at is null then
    -- Already restored (e.g. Undo pressed twice): nothing to do, no duplicate.
    perform private.idempotency_store(v_uid, p_operation_id, 'task_restore', v_payload, p_id);
    return v_old;
  end if;
  if v_old.deleted_at < now() - interval '30 days' then
    raise exception 'task not found' using errcode = 'MK404';
  end if;
  -- A category deleted meanwhile is not restored; the task falls back to no category.
  update public.tasks set
    deleted_at = null,
    category_id = case when exists (
      select 1 from public.categories c where c.id = v_old.category_id and c.archived_at is null
    ) then v_old.category_id else null end
  where id = p_id returning * into v_new;
  insert into public.task_history (task_id, actor_id, event_type, local_day, operation_id)
  values (p_id, v_uid, 'restored', private.user_local_day(v_uid), p_operation_id);
  perform private.idempotency_store(v_uid, p_operation_id, 'task_restore', v_payload, p_id);
  return v_new;
end;
$$;

-- category_delete: moves the category's tasks to "כללי" (after the user confirmed in the UI), then archives it.
create or replace function public.category_delete(p_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cat public.categories;
  v_general uuid;
  v_moved integer;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v_cat from public.categories where id = p_id and user_id = v_uid and archived_at is null for update;
  if not found then raise exception 'category not found' using errcode = 'MK404'; end if;
  if v_cat.is_default_general then
    raise exception 'the general category cannot be deleted' using errcode = 'MK422';
  end if;
  select id into v_general from public.categories where user_id = v_uid and is_default_general;
  update public.tasks set category_id = v_general where owner_id = v_uid and category_id = p_id;
  get diagnostics v_moved = row_count;
  update public.categories set archived_at = now() where id = p_id;
  return v_moved;
end;
$$;

-- ---------------------------------------------------------------------------
-- search_tasks: list, search and filters. SECURITY INVOKER, so RLS limits it to the caller's rows.
-- ---------------------------------------------------------------------------
create or replace function public.search_tasks(
  p_query text default null,
  p_category uuid default null,
  p_status text default null,        -- not_started | in_progress | completed | open | null (all)
  p_date text default null,          -- today | week | overdue | none | null (all)
  p_today date default null,         -- the caller's local day
  p_deleted boolean default false,   -- true = recycle bin (last 30 days)
  p_cursor_created timestamptz default null,
  p_cursor_id uuid default null,
  p_limit integer default 20
)
returns setof public.tasks
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_tz text := coalesce((select timezone from public.preferences where user_id = auth.uid()), 'Asia/Jerusalem');
  v_today date := coalesce(p_today, (now() at time zone v_tz)::date);
  v_pattern text;
begin
  if p_query is not null and btrim(p_query) <> '' then
    -- Escape LIKE wildcards so the text is matched literally.
    v_pattern := '%' || replace(replace(replace(btrim(left(p_query, 100)), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
  select t.* from public.tasks t
  where t.owner_id = auth.uid()
    and (case when p_deleted then t.deleted_at is not null and t.deleted_at >= now() - interval '30 days'
              else t.deleted_at is null end)
    and (v_pattern is null or t.title ilike v_pattern or coalesce(t.description, '') ilike v_pattern)
    and (p_category is null or t.category_id = p_category)
    and (p_status is null
         or (p_status = 'open' and t.status <> 'completed')
         or t.status = p_status)
    and (p_date is null
         or (p_date = 'today' and (t.due_date = v_today
                                   or (t.due_at at time zone v_tz)::date = v_today
                                   or (t.scheduled_start at time zone v_tz)::date = v_today))
         or (p_date = 'week' and (t.due_date between v_today and v_today + 6
                                  or (t.due_at at time zone v_tz)::date between v_today and v_today + 6
                                  or (t.scheduled_start at time zone v_tz)::date between v_today and v_today + 6))
         or (p_date = 'overdue' and t.status <> 'completed'
             and (t.due_date < v_today or t.due_at < now()))
         or (p_date = 'none' and t.due_date is null and t.due_at is null and t.scheduled_start is null))
    and (p_cursor_created is null
         or (t.created_at, t.id) < (p_cursor_created, coalesce(p_cursor_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
  order by t.created_at desc, t.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

-- Purges tasks deleted more than 30 days ago. To be scheduled (pg_cron) once a Supabase project exists.
create or replace function private.purge_deleted_tasks()
returns integer
language plpgsql
set search_path = ''
as $$
declare v_count integer;
begin
  delete from public.tasks where deleted_at < now() - interval '30 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
revoke all on public.categories, public.tasks, public.task_history from anon, authenticated;
revoke all on all tables in schema private from anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;

grant select on public.categories to authenticated;
grant insert (name, color, icon, sort_order) on public.categories to authenticated;
grant update (name, color, icon, sort_order) on public.categories to authenticated;

grant select on public.tasks to authenticated;      -- writes only through RPCs
grant select on public.task_history to authenticated;

alter table public.categories enable row level security;
alter table public.tasks enable row level security;
alter table public.task_history enable row level security;

create policy categories_select_own on public.categories
  for select to authenticated using ((select auth.uid()) = user_id);
create policy categories_insert_own on public.categories
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy categories_update_own on public.categories
  for update to authenticated
  using ((select auth.uid()) = user_id and archived_at is null)
  with check ((select auth.uid()) = user_id);

create policy tasks_select_own on public.tasks
  for select to authenticated using ((select auth.uid()) = owner_id);

create policy task_history_select_own on public.task_history
  for select to authenticated using ((select auth.uid()) = actor_id);

-- user_id on insert comes from the JWT, never from the request body.
alter table public.categories alter column user_id set default auth.uid();

revoke all on function public.task_save(uuid, jsonb, bigint, uuid) from public, anon;
revoke all on function public.task_complete(uuid, boolean, bigint, uuid) from public, anon;
revoke all on function public.task_delete(uuid, bigint, uuid) from public, anon;
revoke all on function public.task_restore(uuid, uuid) from public, anon;
revoke all on function public.category_delete(uuid) from public, anon;
revoke all on function public.search_tasks(text, uuid, text, text, date, boolean, timestamptz, uuid, integer) from public, anon;
grant execute on function public.task_save(uuid, jsonb, bigint, uuid) to authenticated;
grant execute on function public.task_complete(uuid, boolean, bigint, uuid) to authenticated;
grant execute on function public.task_delete(uuid, bigint, uuid) to authenticated;
grant execute on function public.task_restore(uuid, uuid) to authenticated;
grant execute on function public.category_delete(uuid) to authenticated;
grant execute on function public.search_tasks(text, uuid, text, text, date, boolean, timestamptz, uuid, integer) to authenticated;
