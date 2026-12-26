-- Stage 3: subtasks and recurring tasks.
-- Sources: PRD FR02, architecture.md 6.
-- An occurrence is an ordinary task row. Its day is "when"; "must be done by" keeps its distance from that day.
-- Only a few occurrences exist at a time: the latest one that is due and the next two.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.recurrence_rules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly')),
  repeat_interval smallint not null default 1 check (repeat_interval between 1 and 99),
  weekdays smallint[] check (weekdays is null or (cardinality(weekdays) between 1 and 7 and weekdays <@ array[0,1,2,3,4,5,6]::smallint[])),
  month_day smallint check (month_day between 1 and 31), -- a shorter month uses its last day
  start_date date not null,
  until_date date,
  max_count integer check (max_count is null or max_count between 1 and 500),
  timezone text not null check (public.is_valid_timezone(timezone)),
  template jsonb not null,
  generated_until date,  -- a day that was deleted for good is not created again
  checked_day date,      -- the local day on which new occurrences were last looked for
  replaced_by uuid references public.recurrence_rules (id) on delete set null,
  stopped_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1,
  constraint recurrence_weekly_days check ((frequency = 'weekly') = (weekdays is not null)),
  constraint recurrence_month_day check ((frequency = 'monthly') = (month_day is not null)),
  constraint recurrence_one_end check (until_date is null or max_count is null)
);
create index recurrence_rules_owner on public.recurrence_rules (owner_id) where stopped_at is null and replaced_by is null;

-- Only a change of the series itself makes a new version, not the daily creation of occurrences.
create trigger recurrence_rules_touch before update of until_date, replaced_by, stopped_at on public.recurrence_rules
  for each row execute function public.touch_row();

-- occurrence_detached: this occurrence (or this subtask) was changed on its own.
alter table public.tasks
  add column parent_id uuid references public.tasks (id) on delete cascade,
  add column recurrence_id uuid references public.recurrence_rules (id) on delete set null,
  add column occurrence_key date,
  add column occurrence_detached boolean not null default false,
  add constraint tasks_not_own_parent check (parent_id is null or parent_id <> id),
  add constraint tasks_subtask_does_not_repeat check (parent_id is null or recurrence_id is null),
  add constraint tasks_occurrence_key check (recurrence_id is null or occurrence_key is not null);
create unique index tasks_rule_occurrence on public.tasks (recurrence_id, occurrence_key) where recurrence_id is not null;
create index tasks_parent on public.tasks (parent_id) where parent_id is not null;

-- ---------------------------------------------------------------------------
-- Days of a series
-- ---------------------------------------------------------------------------

-- The days of a rule up to p_to, numbered from 1. Weeks start on Sunday.
create function private.rule_days(r public.recurrence_rules, p_to date)
returns table (day date, n bigint)
language sql immutable set search_path = '' as $$
  select x.d, row_number() over (order by x.d)
  from (
    select r.start_date + k * r.repeat_interval as d
    from generate_series(0, (p_to - r.start_date) / r.repeat_interval) k
    where r.frequency = 'daily'
    union all
    select w.sunday + 7 * r.repeat_interval * k + wd
    from (select r.start_date - extract(dow from r.start_date)::int as sunday) w,
      generate_series(0, (p_to - w.sunday) / (7 * r.repeat_interval)) k,
      unnest(r.weekdays) wd
    where r.frequency = 'weekly'
    union all
    select least(m.first + (r.month_day - 1), (m.first + interval '1 month')::date - 1)
    from generate_series(0, (p_to - r.start_date) / (28 * r.repeat_interval) + 1) k,
      lateral (select (date_trunc('month', r.start_date::timestamp) + make_interval(months => k * r.repeat_interval))::date as first) m
    where r.frequency = 'monthly'
  ) x
  where x.d between r.start_date and least(p_to, coalesce(r.until_date, p_to))
$$;

-- The days that should exist now: the latest one that is due, and the next two.
create function private.rule_window(r public.recurrence_rules, p_today date)
returns setof date
language sql immutable set search_path = '' as $$
  with days as (
    select d.day from private.rule_days(r, greatest(p_today, r.start_date)
      + 1 + 3 * r.repeat_interval * case r.frequency when 'daily' then 1 when 'weekly' then 7 else 31 end) d
    where r.max_count is null or d.n <= r.max_count
  )
  (select day from days where day <= p_today order by day desc limit 1)
  union all
  (select day from days where day > p_today order by day limit 2)
$$;

create function private.user_timezone(p_user uuid)
returns text
language sql stable set search_path = '' as $$
  select coalesce((select timezone from public.preferences where user_id = p_user), 'Asia/Jerusalem');
$$;

-- ---------------------------------------------------------------------------
-- Subtasks
-- ---------------------------------------------------------------------------
create function private.subtask_titles(p jsonb)
returns text[]
language plpgsql immutable set search_path = '' as $$
declare v text[];
begin
  if p is null or jsonb_typeof(p) <> 'array' then return '{}'; end if;
  select coalesce(array_agg(btrim(x.t) order by x.n), '{}') into v from jsonb_array_elements_text(p) with ordinality x(t, n);
  if cardinality(v) > 50 then raise exception 'too many subtasks' using errcode = 'MK422'; end if;
  return v;
end;
$$;

create function private.add_subtasks(p_parent public.tasks, p_titles text[])
returns void
language sql set search_path = '' as $$
  insert into public.tasks (owner_id, created_by, title, timezone, parent_id, created_at)
  select p_parent.owner_id, p_parent.owner_id, x.t, p_parent.timezone, p_parent.id, now() + x.n * interval '1 microsecond'
  from unnest(p_titles) with ordinality x(t, n);
$$;

-- ---------------------------------------------------------------------------
-- Occurrences
-- ---------------------------------------------------------------------------

-- Writes the series' fields into one task and links it to its day. Local hours stay the same in summer time.
create function private.apply_occurrence(p_id uuid, r public.recurrence_rules, p_day date)
returns public.tasks
language plpgsql set search_path = '' as $$
declare
  t jsonb := r.template;
  v_time time := (t ->> 'time')::time;
  v_due date := p_day + (t ->> 'due_offset')::integer;
  v_due_time time := (t ->> 'due_time')::time;
  v_minutes integer := (t ->> 'duration_minutes')::integer;
  v_start timestamptz := (p_day + v_time) at time zone r.timezone;
  v_row public.tasks;
begin
  update public.tasks set
    title = t ->> 'title',
    description = t ->> 'description',
    -- A category deleted since then: "כללי", like the tasks that were in it.
    category_id = case when t ->> 'category_id' is not null then coalesce(
      (select c.id from public.categories c where c.id = (t ->> 'category_id')::uuid and c.archived_at is null),
      (select c.id from public.categories c where c.user_id = r.owner_id and c.is_default_general)) end,
    urgency = (t ->> 'urgency')::smallint,
    duration_minutes = v_minutes,
    scheduled_date = case when v_time is null then p_day end,
    scheduled_start = v_start,
    scheduled_end = v_start + make_interval(mins => v_minutes),
    due_date = case when v_due_time is null then v_due end,
    due_at = (v_due + v_due_time) at time zone r.timezone,
    timezone = r.timezone,
    recurrence_id = r.id,
    occurrence_key = p_day,
    occurrence_detached = false
  where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

-- Creates one occurrence with its subtasks, unless that day already exists.
create function private.create_occurrence(r public.recurrence_rules, p_day date)
returns uuid
language plpgsql set search_path = '' as $$
declare
  v_id uuid;
begin
  insert into public.tasks (owner_id, created_by, title, recurrence_id, occurrence_key, created_at)
  -- The list shows the newest first. A series stays together in it, with the nearest day first.
  values (r.owner_id, r.owner_id, r.template ->> 'title', r.id, p_day,
    coalesce((select min(created_at) - interval '1 microsecond' from public.tasks where recurrence_id = r.id), now()))
  on conflict (recurrence_id, occurrence_key) where recurrence_id is not null do nothing
  returning id into v_id;
  if v_id is not null then
    perform private.add_subtasks(private.apply_occurrence(v_id, r, p_day), private.subtask_titles(r.template -> 'subtasks'));
  end if;
  return v_id;
end;
$$;

-- Creates what is missing in a series today. Running it again changes nothing.
create function private.fill_series(p_rule uuid)
returns void
language plpgsql set search_path = '' as $$
declare
  r public.recurrence_rules;
  v_today date;
  v_day date;
  v_last date;
begin
  select * into r from public.recurrence_rules where id = p_rule for update;
  if r.stopped_at is not null or r.replaced_by is not null then return; end if;
  v_today := (now() at time zone r.timezone)::date;
  v_last := r.generated_until;
  for v_day in select d from private.rule_window(r, v_today) d order by d loop
    if r.generated_until is null or v_day > r.generated_until then
      perform private.create_occurrence(r, v_day);
      v_last := greatest(coalesce(v_last, v_day), v_day);
    end if;
  end loop;
  update public.recurrence_rules set generated_until = v_last, checked_day = v_today where id = r.id;
end;
$$;

-- Checks a requested rule and stores it.
create function private.insert_rule(p_user uuid, p_rule jsonb, p_template jsonb, p_tz text, p_month_day integer)
returns public.recurrence_rules
language plpgsql set search_path = '' as $$
declare
  v_start date := (p_rule ->> 'start')::date;
  v_freq text := p_rule ->> 'frequency';
  v_until date := (p_rule ->> 'until')::date;
  v_category uuid := (p_template ->> 'category_id')::uuid;
  v_title text := btrim(coalesce(p_template ->> 'title', ''));
  r public.recurrence_rules;
begin
  if v_start is null or v_until < v_start then
    raise exception 'invalid start or end' using errcode = 'MK422';
  end if;
  if char_length(v_title) not between 1 and 200 then
    raise exception 'title required' using errcode = 'MK422';
  end if;
  if v_category is not null and not exists (
    select 1 from public.categories where id = v_category and user_id = p_user and archived_at is null
  ) then
    raise exception 'category not found' using errcode = 'MK404';
  end if;
  insert into public.recurrence_rules (owner_id, frequency, repeat_interval, weekdays, month_day, start_date, until_date, max_count, timezone, template)
  values (
    p_user, v_freq, coalesce((p_rule ->> 'interval')::smallint, 1),
    case when v_freq = 'weekly' then (
      select array_agg(distinct x::smallint) from jsonb_array_elements_text(p_rule -> 'weekdays') x) end,
    case when v_freq = 'monthly' then coalesce(p_month_day, extract(day from v_start)::int) end,
    v_start, v_until, (p_rule ->> 'count')::integer, p_tz,
    jsonb_build_object(
      'title', v_title,
      'description', nullif(btrim(coalesce(p_template ->> 'description', '')), ''),
      'category_id', v_category,
      'urgency', (p_template ->> 'urgency')::smallint,
      'duration_minutes', (p_template ->> 'duration_minutes')::integer,
      'time', (p_template ->> 'time')::time,
      'due_offset', (p_template ->> 'due_offset')::integer,
      'due_time', (p_template ->> 'due_time')::time,
      'subtasks', to_jsonb(private.subtask_titles(p_template -> 'subtasks')))
  ) returning * into r;
  return r;
end;
$$;

create function private.first_day(r public.recurrence_rules)
returns date
language plpgsql immutable set search_path = '' as $$
declare v_day date;
begin
  select min(d) into v_day from private.rule_window(r, r.start_date) d;
  if v_day is null then raise exception 'the series has no days' using errcode = 'MK422'; end if;
  return v_day;
end;
$$;

create function private.current_subtask_titles(p_task uuid)
returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(title order by created_at, id), '[]') from public.tasks where parent_id = p_task and deleted_at is null;
$$;

create function private.set_status(p_id uuid, p_status text)
returns public.tasks
language sql set search_path = '' as $$
  update public.tasks set
    status = coalesce(p_status, 'not_started'),
    completed_at = case when p_status = 'completed' then coalesce(completed_at, now()) end
  where id = p_id returning *;
$$;

-- ---------------------------------------------------------------------------
-- recurrence_create: a new recurring task, or an existing task that starts to repeat. Returns the first occurrence.
-- ---------------------------------------------------------------------------
create function public.recurrence_create(p_task_id uuid, p_rule jsonb, p_template jsonb, p_expected_version bigint, p_operation_id uuid)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('task', p_task_id, 'rule', p_rule, 'template', p_template, 'v', p_expected_version);
  v_done uuid;
  v_tz text;
  r public.recurrence_rules;
  v_old public.tasks;
  v_task public.tasks;
  v_id uuid := p_task_id;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'recurrence_create', v_payload);
  if v_done is not null then
    select * into v_task from public.tasks where id = v_done and owner_id = v_uid;
    return v_task;
  end if;
  if p_task_id is not null then
    if p_expected_version is null then raise exception 'expected version required' using errcode = 'MK400'; end if;
    v_old := private.lock_own_task(p_task_id, v_uid, p_expected_version, false);
    if v_old.parent_id is not null or exists (
      select 1 from public.recurrence_rules where id = v_old.recurrence_id and stopped_at is null and replaced_by is null
    ) then
      raise exception 'this task cannot start a series' using errcode = 'MK422';
    end if;
    p_template := p_template || jsonb_build_object('subtasks', private.current_subtask_titles(p_task_id));
  end if;
  v_tz := private.user_timezone(v_uid);
  if (p_rule ->> 'start')::date < (now() at time zone v_tz)::date then
    raise exception 'the start is in the past' using errcode = 'MK422';
  end if;

  r := private.insert_rule(v_uid, p_rule, p_template, v_tz, null);
  if v_id is null then
    v_id := private.create_occurrence(r, private.first_day(r));
  else
    perform private.apply_occurrence(v_id, r, private.first_day(r));
  end if;
  v_task := private.set_status(v_id, p_template ->> 'status');
  perform private.fill_series(r.id);

  insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day, operation_id)
  values (v_id, v_uid, case when p_task_id is null then 'created' else 'rescheduled' end,
    case when p_task_id is not null then private.schedule_of(v_old) end, private.schedule_of(v_task), private.user_local_day(v_uid), p_operation_id);
  perform private.idempotency_store(v_uid, p_operation_id, 'recurrence_create', v_payload, v_id);
  return v_task;
end;
$$;

-- Locks the active series of an occurrence.
create function private.lock_series(p_task public.tasks, p_expected bigint)
returns public.recurrence_rules
language plpgsql set search_path = '' as $$
declare r public.recurrence_rules;
begin
  select * into r from public.recurrence_rules where id = p_task.recurrence_id and owner_id = p_task.owner_id for update;
  if not found then raise exception 'series not found' using errcode = 'MK404'; end if;
  if r.version is distinct from p_expected or r.stopped_at is not null or r.replaced_by is not null then
    raise exception 'series changed elsewhere' using errcode = 'MK409';
  end if;
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- recurrence_change_future: "this time and all the following ones".
-- The old rule ends before this occurrence and a new one starts with it. Earlier, completed and separately changed
-- occurrences stay as they are.
-- ---------------------------------------------------------------------------
create function public.recurrence_change_future(
  p_task_id uuid, p_rule jsonb, p_template jsonb, p_expected_version bigint, p_rule_version bigint, p_operation_id uuid
)
returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('task', p_task_id, 'rule', p_rule, 'template', p_template, 'v', p_expected_version, 'rv', p_rule_version);
  v_done uuid;
  o public.recurrence_rules;
  r public.recurrence_rules;
  v_old public.tasks;
  v_task public.tasks;
  v_start date := (p_rule ->> 'start')::date;
  v_first date;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'recurrence_change_future', v_payload);
  if v_done is not null then
    select * into v_task from public.tasks where id = v_done and owner_id = v_uid;
    return v_task;
  end if;
  if p_expected_version is null then raise exception 'expected version required' using errcode = 'MK400'; end if;
  v_old := private.lock_own_task(p_task_id, v_uid, p_expected_version, false);
  o := private.lock_series(v_old, p_rule_version);
  if v_start <= (select max(occurrence_key) from public.tasks where recurrence_id = o.id and occurrence_key < v_old.occurrence_key) then
    raise exception 'earlier than the previous occurrence' using errcode = 'MK425';
  end if;

  r := private.insert_rule(v_uid, p_rule, p_template || jsonb_build_object('subtasks', private.current_subtask_titles(p_task_id)), o.timezone,
    -- A series of the 31st that is edited in February is still a series of the 31st.
    case when v_start = v_old.occurrence_key then o.month_day end);
  v_first := private.first_day(r);
  update public.recurrence_rules set until_date = v_old.occurrence_key - 1, max_count = null, replaced_by = r.id where id = o.id;

  -- Later occurrences nobody touched are created again from the new rule.
  delete from public.tasks t
  where t.recurrence_id = o.id and t.occurrence_key > v_old.occurrence_key
    and not t.occurrence_detached and t.status = 'not_started' and t.deleted_at is null
    and not exists (
      select 1 from public.tasks s
      where s.parent_id = t.id and (s.occurrence_detached or s.status <> 'not_started' or s.deleted_at is not null));
  -- The rest keep their own content and move along, so that their day is not created twice.
  update public.tasks set
    recurrence_id = case when occurrence_key > v_first then r.id end,
    occurrence_detached = true
  where recurrence_id = o.id and occurrence_key > v_old.occurrence_key;

  perform private.apply_occurrence(p_task_id, r, v_first);
  v_task := private.set_status(p_task_id, p_template ->> 'status');
  perform private.fill_series(r.id);

  insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day, operation_id)
  values (p_task_id, v_uid,
    case when private.schedule_of(v_old) is distinct from private.schedule_of(v_task) then 'rescheduled' else 'updated' end,
    private.schedule_of(v_old), private.schedule_of(v_task), private.user_local_day(v_uid), p_operation_id);
  perform private.idempotency_store(v_uid, p_operation_id, 'recurrence_change_future', v_payload, p_task_id);
  return v_task;
end;
$$;

-- ---------------------------------------------------------------------------
-- recurrence_stop: no more occurrences. Later open ones go to the recycle bin; completed ones stay.
-- p_delete_this also moves this occurrence there. Stopping again changes nothing.
-- ---------------------------------------------------------------------------
create function public.recurrence_stop(p_task_id uuid, p_delete_this boolean, p_rule_version bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_task public.tasks;
  r public.recurrence_rules;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_task := private.lock_own_task(p_task_id, v_uid, null, true);
  if exists (select 1 from public.recurrence_rules where id = v_task.recurrence_id and stopped_at is not null) then return; end if;
  r := private.lock_series(v_task, p_rule_version);
  with gone as (
    update public.tasks set deleted_at = now()
    where recurrence_id = r.id and deleted_at is null
      and ((occurrence_key > v_task.occurrence_key and status <> 'completed') or (p_delete_this and id = p_task_id))
    returning id
  )
  insert into public.task_history (task_id, actor_id, event_type, local_day)
  select id, v_uid, 'deleted', private.user_local_day(v_uid) from gone;
  update public.recurrence_rules set stopped_at = now() where id = r.id;
end;
$$;

-- The series of an occurrence, as the task screen needs it.
create function public.task_recurrence(p_task_id uuid)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'frequency', r.frequency, 'interval', r.repeat_interval, 'weekdays', r.weekdays, 'month_day', r.month_day,
    'until', r.until_date, 'version', r.version, 'active', r.stopped_at is null and r.replaced_by is null,
    -- How many times are left, this one included.
    'count', r.max_count - (select count(*) from private.rule_days(r, t.occurrence_key)) + 1)
  from public.tasks t join public.recurrence_rules r on r.id = t.recurrence_id
  where t.id = p_task_id and t.owner_id = auth.uid();
$$;

-- Creates the occurrences that became due since the last visit. Each series is checked once a day.
create function public.recurrence_catch_up()
returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  for v_id in
    select id from public.recurrence_rules
    where owner_id = auth.uid() and stopped_at is null and replaced_by is null
      and checked_day is distinct from (now() at time zone timezone)::date
  loop
    perform private.fill_series(v_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- task_save: subtasks (parent_id and subtasks are used on creation only)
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
  v_parent uuid := nullif(p_fields ->> 'parent_id', '')::uuid;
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
    if v_parent is not null then
      -- Same owner, one level deep. Another user's task looks exactly like a missing one.
      perform 1 from public.tasks where id = v_parent and owner_id = v_uid and deleted_at is null for update;
      if not found then raise exception 'task not found' using errcode = 'MK404'; end if;
      if exists (select 1 from public.tasks where id = v_parent and parent_id is not null) then
        raise exception 'a subtask cannot have subtasks' using errcode = 'MK422';
      end if;
      if (select count(*) from public.tasks where parent_id = v_parent and deleted_at is null) >= 50 then
        raise exception 'too many subtasks' using errcode = 'MK422';
      end if;
    end if;
    insert into public.tasks (
      owner_id, created_by, title, description, category_id, status, urgency,
      due_date, due_at, scheduled_date, scheduled_start, scheduled_end, duration_minutes, timezone, completed_at,
      parent_id, occurrence_detached
    ) values (
      v_uid, v_uid,
      btrim(coalesce(p_fields ->> 'title', '')),
      nullif(btrim(coalesce(p_fields ->> 'description', '')), ''),
      v_category, v_status,
      (p_fields ->> 'urgency')::smallint,
      (p_fields ->> 'due_date')::date, (p_fields ->> 'due_at')::timestamptz,
      (p_fields ->> 'scheduled_date')::date, (p_fields ->> 'scheduled_start')::timestamptz, (p_fields ->> 'scheduled_end')::timestamptz,
      (p_fields ->> 'duration_minutes')::integer, p_fields ->> 'timezone',
      case when v_status = 'completed' then now() end,
      v_parent, v_parent is not null
    ) returning * into v_new;
    if v_parent is null then
      perform private.add_subtasks(v_new, private.subtask_titles(p_fields -> 'subtasks'));
    end if;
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
      due_date = (p_fields ->> 'due_date')::date,
      due_at = (p_fields ->> 'due_at')::timestamptz,
      scheduled_date = (p_fields ->> 'scheduled_date')::date,
      scheduled_start = (p_fields ->> 'scheduled_start')::timestamptz,
      scheduled_end = (p_fields ->> 'scheduled_end')::timestamptz,
      duration_minutes = (p_fields ->> 'duration_minutes')::integer,
      timezone = p_fields ->> 'timezone',
      completed_at = case
        when v_status = 'completed' then coalesce(v_old.completed_at, now())
        else null end,
      -- Changed on its own: later changes of the whole series leave it as it is.
      occurrence_detached = v_old.recurrence_id is not null or v_old.parent_id is not null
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

-- ---------------------------------------------------------------------------
-- search_tasks: subtasks are shown inside their task; searching their name finds the task.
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
              else t.deleted_at is null and t.parent_id is null end)
    and (v_pattern is null or t.title ilike v_pattern or coalesce(t.description, '') ilike v_pattern
         or exists (select 1 from public.tasks s where s.parent_id = t.id and s.deleted_at is null and s.title ilike v_pattern))
    and (p_category is null or t.category_id = p_category)
    and (p_status is null
         or (p_status = 'open' and t.status <> 'completed')
         or t.status = p_status)
    and (p_date is null
         or (p_date = 'today' and (t.due_date = v_today
                                   or t.scheduled_date = v_today
                                   or (t.due_at at time zone v_tz)::date = v_today
                                   or (t.scheduled_start at time zone v_tz)::date = v_today))
         or (p_date = 'week' and (t.due_date between v_today and v_today + 6
                                  or t.scheduled_date between v_today and v_today + 6
                                  or (t.due_at at time zone v_tz)::date between v_today and v_today + 6
                                  or (t.scheduled_start at time zone v_tz)::date between v_today and v_today + 6))
         or (p_date = 'overdue' and t.status <> 'completed'
             and (t.due_date < v_today or t.due_at < now()))
         or (p_date = 'none' and t.due_date is null and t.due_at is null and t.scheduled_date is null and t.scheduled_start is null))
    and (p_cursor_created is null
         or (t.created_at, t.id) < (p_cursor_created, coalesce(p_cursor_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
  order by t.created_at desc, t.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on public.recurrence_rules from anon, authenticated;
grant select on public.recurrence_rules to authenticated; -- writes only through the functions
alter table public.recurrence_rules enable row level security;
create policy recurrence_rules_select_own on public.recurrence_rules
  for select to authenticated using ((select auth.uid()) = owner_id);

revoke all on function public.recurrence_create(uuid, jsonb, jsonb, bigint, uuid) from public, anon;
revoke all on function public.recurrence_change_future(uuid, jsonb, jsonb, bigint, bigint, uuid) from public, anon;
revoke all on function public.recurrence_stop(uuid, boolean, bigint) from public, anon;
revoke all on function public.task_recurrence(uuid) from public, anon;
revoke all on function public.recurrence_catch_up() from public, anon;
grant execute on function public.recurrence_create(uuid, jsonb, jsonb, bigint, uuid) to authenticated;
grant execute on function public.recurrence_change_future(uuid, jsonb, jsonb, bigint, bigint, uuid) to authenticated;
grant execute on function public.recurrence_stop(uuid, boolean, bigint) to authenticated;
grant execute on function public.task_recurrence(uuid) to authenticated;
grant execute on function public.recurrence_catch_up() to authenticated;
