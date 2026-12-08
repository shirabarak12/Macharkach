-- M3: subtasks, recurring tasks and dependencies.
-- Sources: PRD FR02 (recurrence, subtasks, dependencies), S05; architecture.md §6.1, §9.
-- Same rules as M2: writes only through RPCs, expected version + operation id, owner checked in every RPC.

-- ---------------------------------------------------------------------------
-- recurrence_rules: one rule per series. Occurrences are ordinary task rows.
-- Day-31 policy ([open] in architecture §9, default proposed there): a monthly
-- series on day 29-31 skips months that do not have that day. Shown in the UI.
-- ---------------------------------------------------------------------------
create table public.recurrence_rules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly')),
  repeat_interval smallint not null default 1 check (repeat_interval between 1 and 99),
  weekdays smallint[] check (weekdays is null or (cardinality(weekdays) between 1 and 7 and weekdays <@ array[0,1,2,3,4,5,6]::smallint[])),
  anchor_local date not null,
  until_date date,
  max_count integer check (max_count is null or max_count between 1 and 500),
  timezone text not null check (public.is_valid_timezone(timezone)),
  template jsonb not null,
  generated_until date,
  previous_rule_id uuid references public.recurrence_rules (id) on delete set null,
  replaced_by uuid references public.recurrence_rules (id) on delete set null,
  stopped_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1,
  constraint recurrence_weekly_days check ((frequency = 'weekly') = (weekdays is not null)),
  constraint recurrence_one_end check (until_date is null or max_count is null)
);
create index recurrence_rules_owner on public.recurrence_rules (owner_id) where stopped_at is null and replaced_by is null;

create trigger recurrence_rules_touch before update on public.recurrence_rules
  for each row execute function public.touch_row();

-- ---------------------------------------------------------------------------
-- tasks: subtask parent and recurrence link.
-- ---------------------------------------------------------------------------
alter table public.tasks
  add column parent_id uuid references public.tasks (id) on delete cascade,
  add column recurrence_id uuid references public.recurrence_rules (id) on delete set null,
  add column occurrence_key date,
  add column occurrence_detached boolean not null default false,
  add constraint tasks_not_own_parent check (parent_id is null or parent_id <> id),
  add constraint tasks_occurrence_key check ((recurrence_id is null) or (occurrence_key is not null));

create unique index tasks_rule_occurrence on public.tasks (recurrence_id, occurrence_key) where recurrence_id is not null;
create index tasks_parent on public.tasks (parent_id) where parent_id is not null;

-- ---------------------------------------------------------------------------
-- task_dependencies: task_id waits for depends_on_id. Same owner only.
-- ---------------------------------------------------------------------------
create table public.task_dependencies (
  task_id uuid not null references public.tasks (id) on delete cascade,
  depends_on_id uuid not null references public.tasks (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (task_id, depends_on_id),
  constraint task_dependencies_not_self check (task_id <> depends_on_id)
);
create index task_dependencies_prereq on public.task_dependencies (depends_on_id);

-- ---------------------------------------------------------------------------
-- Recurrence helpers
-- ---------------------------------------------------------------------------

-- All occurrence days of a rule from its anchor up to p_to (inclusive), with their ordinal.
create or replace function private.rule_days(r public.recurrence_rules, p_to date)
returns table (day date, n bigint)
language sql
stable
set search_path = ''
as $$
  select d.day, row_number() over (order by d.day) as n
  from (
    select g::date as day
    from generate_series(r.anchor_local::timestamp, least(p_to, coalesce(r.until_date, p_to))::timestamp, interval '1 day') g
  ) d
  where case r.frequency
    when 'daily' then (d.day - r.anchor_local) % r.repeat_interval = 0
    -- Weeks start on Sunday (Israel). Week index counted from the anchor's week.
    when 'weekly' then extract(dow from d.day)::smallint = any (r.weekdays)
      and ((d.day - extract(dow from d.day)::int) - (r.anchor_local - extract(dow from r.anchor_local)::int)) / 7 % r.repeat_interval = 0
    -- Months without the anchor's day are skipped (day-31 policy).
    when 'monthly' then extract(day from d.day) = extract(day from r.anchor_local)
      and ((extract(year from d.day) - extract(year from r.anchor_local)) * 12
           + extract(month from d.day) - extract(month from r.anchor_local))::int % r.repeat_interval = 0
  end
  order by d.day
$$;

-- Days to exist for a rule right now: every occurrence up to today, plus the next one.
-- Keeps lists short; the calendar (M4) can widen the window later.
create or replace function private.rule_window(r public.recurrence_rules, p_today date)
returns table (day date)
language sql
stable
set search_path = ''
as $$
  with days as (
    select x.day, x.n from private.rule_days(r, greatest(p_today, r.anchor_local) + 800) x
    where r.max_count is null or x.n <= r.max_count
  )
  select day from days where day <= p_today
  union
  select min(day) from days where day > p_today
$$;

-- Builds the task fields of one occurrence from the rule's template.
create or replace function private.occurrence_values(r public.recurrence_rules, p_day date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  t jsonb := r.template;
  v_due_time time := nullif(t ->> 'due_time', '')::time;
  v_sched_time time := nullif(t ->> 'scheduled_time', '')::time;
  v_duration integer := (t ->> 'duration_minutes')::integer;
  v_start timestamptz;
begin
  if v_sched_time is not null then
    v_start := (p_day + v_sched_time) at time zone r.timezone;
  end if;
  return jsonb_build_object(
    'due_date', case when v_due_time is null then p_day end,
    'due_at', case when v_due_time is not null then (p_day + v_due_time) at time zone r.timezone end,
    'scheduled_start', v_start,
    'scheduled_end', case when v_start is not null and v_duration is not null then v_start + make_interval(mins => v_duration) end
  );
end;
$$;

-- Creates the occurrences that are due for a rule and do not exist yet. Returns how many were created.
create or replace function private.materialize_rule(p_rule uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  r public.recurrence_rules;
  v_today date;
  v_count integer;
  v_last date;
begin
  select * into r from public.recurrence_rules where id = p_rule for update;
  if not found or r.stopped_at is not null then return 0; end if;
  v_today := (now() at time zone r.timezone)::date;
  with created as (
    insert into public.tasks (
      owner_id, created_by, title, description, category_id, urgency, importance,
      due_date, due_at, scheduled_start, scheduled_end, duration_minutes, timezone,
      recurrence_id, occurrence_key
    )
    select r.owner_id, r.owner_id,
      r.template ->> 'title',
      nullif(r.template ->> 'description', ''),
      (select c.id from public.categories c
        where c.id = nullif(r.template ->> 'category_id', '')::uuid and c.archived_at is null),
      (r.template ->> 'urgency')::smallint, (r.template ->> 'importance')::smallint,
      (v ->> 'due_date')::date, (v ->> 'due_at')::timestamptz,
      (v ->> 'scheduled_start')::timestamptz, (v ->> 'scheduled_end')::timestamptz,
      (r.template ->> 'duration_minutes')::integer, r.timezone,
      r.id, w.day
    from private.rule_window(r, v_today) w
    cross join lateral private.occurrence_values(r, w.day) v
    where w.day is not null and (r.generated_until is null or w.day > r.generated_until)
    on conflict (recurrence_id, occurrence_key) where recurrence_id is not null do nothing
    returning occurrence_key
  )
  select count(*) into v_count from created;
  -- Remember how far the series was generated, so a day deleted for good is not created again.
  select max(w.day) into v_last from private.rule_window(r, v_today) w;
  if v_last is not null then
    update public.recurrence_rules set generated_until = greatest(coalesce(generated_until, v_last), v_last)
    where id = r.id;
  end if;
  return v_count;
end;
$$;

-- Validates a rule request. Returns a normalized jsonb.
create or replace function private.normalize_rule(p_rule jsonb, p_today date)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_freq text := p_rule ->> 'frequency';
  v_interval integer := coalesce((p_rule ->> 'interval')::integer, 1);
  v_anchor date := (p_rule ->> 'start')::date;
  v_end text := coalesce(p_rule ->> 'end_kind', 'none');
  v_until date := nullif(p_rule ->> 'until', '')::date;
  v_count integer := (p_rule ->> 'count')::integer;
  v_days smallint[];
begin
  if v_freq is null or v_freq not in ('daily', 'weekly', 'monthly') then
    raise exception 'invalid frequency' using errcode = 'MK422';
  end if;
  if v_interval < 1 or v_interval > 99 then
    raise exception 'invalid interval' using errcode = 'MK422';
  end if;
  if v_anchor is null then
    raise exception 'start date required' using errcode = 'MK422';
  end if;
  if p_today is not null and v_anchor < p_today then
    raise exception 'start date in the past' using errcode = 'MK422';
  end if;
  if v_freq = 'weekly' then
    select array_agg(distinct x::smallint order by x::smallint) into v_days
    from jsonb_array_elements_text(coalesce(p_rule -> 'weekdays', '[]'::jsonb)) x;
    if v_days is null then
      v_days := array[extract(dow from v_anchor)::smallint];
    end if;
  end if;
  if v_end = 'until' then
    if v_until is null or v_until < v_anchor then
      raise exception 'end date must be on or after the start' using errcode = 'MK422';
    end if;
    v_count := null;
  elsif v_end = 'count' then
    if v_count is null or v_count < 1 or v_count > 500 then
      raise exception 'invalid occurrence count' using errcode = 'MK422';
    end if;
    v_until := null;
  elsif v_end = 'none' then
    v_until := null; v_count := null;
  else
    raise exception 'invalid end' using errcode = 'MK422';
  end if;
  return jsonb_build_object('frequency', v_freq, 'interval', v_interval, 'weekdays', to_jsonb(v_days),
    'start', v_anchor, 'until', v_until, 'count', v_count);
end;
$$;

-- Validates a template (the fields copied to each occurrence).
create or replace function private.normalize_template(p_user uuid, p_t jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_title text := btrim(coalesce(p_t ->> 'title', ''));
  v_category uuid := nullif(p_t ->> 'category_id', '')::uuid;
begin
  if char_length(v_title) not between 1 and 200 then
    raise exception 'title required' using errcode = 'MK422';
  end if;
  if v_category is not null and not exists (
    select 1 from public.categories where id = v_category and user_id = p_user and archived_at is null
  ) then
    raise exception 'category not found' using errcode = 'MK404';
  end if;
  return jsonb_build_object(
    'title', v_title,
    'description', nullif(btrim(coalesce(p_t ->> 'description', '')), ''),
    'category_id', v_category,
    'urgency', (p_t ->> 'urgency')::smallint,
    'importance', (p_t ->> 'importance')::smallint,
    'duration_minutes', (p_t ->> 'duration_minutes')::integer,
    'due_time', nullif(p_t ->> 'due_time', '')::time,
    'scheduled_time', nullif(p_t ->> 'scheduled_time', '')::time
  );
end;
$$;

create or replace function private.insert_rule(p_user uuid, p_rule jsonb, p_template jsonb, p_tz text, p_previous uuid)
returns public.recurrence_rules
language sql
set search_path = ''
as $$
  insert into public.recurrence_rules (owner_id, frequency, repeat_interval, weekdays, anchor_local, until_date, max_count,
    timezone, template, previous_rule_id)
  values (p_user, p_rule ->> 'frequency', (p_rule ->> 'interval')::smallint,
    (select array_agg(x::smallint) from jsonb_array_elements_text(case when jsonb_typeof(p_rule -> 'weekdays') = 'array' then p_rule -> 'weekdays' end) x),
    (p_rule ->> 'start')::date, (p_rule ->> 'until')::date, (p_rule ->> 'count')::integer,
    p_tz, p_template, p_previous)
  returning *;
$$;

create or replace function private.user_timezone(p_user uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce((select timezone from public.preferences where user_id = p_user), 'Asia/Jerusalem');
$$;

-- ---------------------------------------------------------------------------
-- recurrence_create: new recurring task, or turns an existing task into the first occurrence.
-- Returns the first occurrence.
-- ---------------------------------------------------------------------------
create or replace function public.recurrence_create(
  p_rule jsonb, p_template jsonb, p_task_id uuid, p_expected_version bigint, p_operation_id uuid
)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('rule', p_rule, 'template', p_template, 'task', p_task_id, 'v', p_expected_version);
  v_done uuid;
  v_tz text;
  v_rule jsonb;
  v_template jsonb;
  r public.recurrence_rules;
  v_task public.tasks;
  v_first date;
  v_vals jsonb;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'recurrence_create', v_payload);
  if v_done is not null then
    select * into v_task from public.tasks where id = v_done and owner_id = v_uid;
    return v_task;
  end if;

  v_tz := private.user_timezone(v_uid);
  v_rule := private.normalize_rule(p_rule, (now() at time zone v_tz)::date);
  v_template := private.normalize_template(v_uid, p_template);
  r := private.insert_rule(v_uid, v_rule, v_template, v_tz, null);

  select min(day) into v_first from private.rule_window(r, (now() at time zone v_tz)::date);
  if v_first is null then
    raise exception 'the rule has no occurrences' using errcode = 'MK422';
  end if;

  if p_task_id is not null then
    if p_expected_version is null then raise exception 'expected version required' using errcode = 'MK400'; end if;
    v_task := private.lock_own_task(p_task_id, v_uid, p_expected_version, false);
    if v_task.parent_id is not null then
      raise exception 'a subtask cannot repeat' using errcode = 'MK422';
    end if;
    if v_task.recurrence_id is not null then
      raise exception 'the task already repeats' using errcode = 'MK422';
    end if;
    v_vals := private.occurrence_values(r, v_first);
    update public.tasks set
      title = v_template ->> 'title',
      description = v_template ->> 'description',
      category_id = (v_template ->> 'category_id')::uuid,
      urgency = (v_template ->> 'urgency')::smallint,
      importance = (v_template ->> 'importance')::smallint,
      duration_minutes = (v_template ->> 'duration_minutes')::integer,
      due_date = (v_vals ->> 'due_date')::date,
      due_at = (v_vals ->> 'due_at')::timestamptz,
      scheduled_start = (v_vals ->> 'scheduled_start')::timestamptz,
      scheduled_end = (v_vals ->> 'scheduled_end')::timestamptz,
      timezone = v_tz,
      recurrence_id = r.id,
      occurrence_key = v_first
    where id = p_task_id;
    insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day, operation_id)
    select p_task_id, v_uid, 'updated', private.schedule_of(v_task), private.schedule_of(t), private.user_local_day(v_uid), p_operation_id
    from public.tasks t where t.id = p_task_id;
  end if;

  perform private.materialize_rule(r.id);
  select * into v_task from public.tasks where recurrence_id = r.id and occurrence_key = v_first;
  if p_task_id is null then
    insert into public.task_history (task_id, actor_id, event_type, new_schedule, local_day, operation_id)
    values (v_task.id, v_uid, 'created', private.schedule_of(v_task), private.user_local_day(v_uid), p_operation_id);
  end if;
  perform private.idempotency_store(v_uid, p_operation_id, 'recurrence_create', v_payload, v_task.id);
  return v_task;
end;
$$;

-- ---------------------------------------------------------------------------
-- recurrence_update_future: "this occurrence and all following ones".
-- The old rule ends the day before; a new rule starts at p_from_day.
-- Earlier occurrences, completed occurrences and occurrences edited on their own are not changed.
-- ---------------------------------------------------------------------------
create or replace function public.recurrence_update_future(
  p_rule_id uuid, p_from_day date, p_rule jsonb, p_template jsonb, p_expected_version bigint, p_operation_id uuid
)
returns public.recurrence_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('rule_id', p_rule_id, 'from', p_from_day, 'rule', p_rule, 'template', p_template, 'v', p_expected_version);
  v_done uuid;
  o public.recurrence_rules;
  r public.recurrence_rules;
  v_rule jsonb;
  v_template jsonb;
  v_before integer;
  v_today date;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'recurrence_update_future', v_payload);
  if v_done is not null then
    select * into r from public.recurrence_rules where id = v_done and owner_id = v_uid;
    return r;
  end if;
  select * into o from public.recurrence_rules where id = p_rule_id for update;
  if not found or o.owner_id <> v_uid then raise exception 'series not found' using errcode = 'MK404'; end if;
  if o.replaced_by is not null or o.stopped_at is not null then
    raise exception 'series was changed or stopped' using errcode = 'MK422';
  end if;
  if p_expected_version is null or o.version <> p_expected_version then
    raise exception 'series changed elsewhere' using errcode = 'MK409', detail = o.version::text;
  end if;
  if p_from_day is null or p_from_day < o.anchor_local then
    raise exception 'invalid occurrence' using errcode = 'MK422';
  end if;

  v_today := (now() at time zone o.timezone)::date;
  -- The new rule starts at the edited occurrence, or later if the user moved the start.
  -- normalize_rule gets no "today", so an overdue occurrence can still be edited.
  v_rule := private.normalize_rule(p_rule || jsonb_build_object('start',
    greatest(coalesce(nullif(p_rule ->> 'start', '')::date, p_from_day), p_from_day)), null);
  v_template := private.normalize_template(v_uid, p_template);
  -- "After N times" keeps counting the whole series.
  if v_rule ->> 'count' is not null then
    select count(*) into v_before from private.rule_days(o, p_from_day - 1)
    where o.max_count is null or n <= o.max_count;
    v_rule := jsonb_set(v_rule, '{count}', to_jsonb(greatest((v_rule ->> 'count')::integer - v_before, 1)));
  end if;

  r := private.insert_rule(v_uid, v_rule, v_template, o.timezone, o.id);
  -- generated_until for the new rule: occurrences are matched below, the rest are created by materialize_rule.
  update public.recurrence_rules set until_date = p_from_day - 1, max_count = null, replaced_by = r.id
  where id = o.id;

  -- Untouched future occurrences that the new rule no longer has are removed (they were never worked on).
  delete from public.tasks t
  where t.recurrence_id = o.id and t.occurrence_key >= p_from_day
    and not t.occurrence_detached and t.status <> 'completed' and t.deleted_at is null
    and not exists (select 1 from public.tasks c where c.parent_id = t.id)
    and not exists (select 1 from public.task_dependencies d where d.task_id = t.id or d.depends_on_id = t.id)
    and t.occurrence_key not in (
      select x.day from private.rule_days(r, greatest(v_today, p_from_day) + 800) x
      where r.max_count is null or x.n <= r.max_count);

  -- Untouched future occurrences that stay are updated from the new template.
  update public.tasks t set
    title = v_template ->> 'title',
    description = v_template ->> 'description',
    category_id = (v_template ->> 'category_id')::uuid,
    urgency = (v_template ->> 'urgency')::smallint,
    importance = (v_template ->> 'importance')::smallint,
    duration_minutes = (v_template ->> 'duration_minutes')::integer,
    due_date = (v.vals ->> 'due_date')::date,
    due_at = (v.vals ->> 'due_at')::timestamptz,
    scheduled_start = (v.vals ->> 'scheduled_start')::timestamptz,
    scheduled_end = (v.vals ->> 'scheduled_end')::timestamptz
  from (select x.id, private.occurrence_values(r, x.occurrence_key) as vals from public.tasks x
        where x.recurrence_id = o.id and x.occurrence_key >= p_from_day) v
  where t.id = v.id and not t.occurrence_detached and t.status <> 'completed' and t.deleted_at is null;

  -- Every remaining row from p_from_day on (edited, completed, deleted) moves to the new rule,
  -- so the same day is never created twice. Their own fields stay as they are.
  update public.tasks set recurrence_id = r.id
  where recurrence_id = o.id and occurrence_key >= p_from_day;

  perform private.materialize_rule(r.id);
  select * into r from public.recurrence_rules where id = r.id;
  perform private.idempotency_store(v_uid, p_operation_id, 'recurrence_update_future', v_payload, r.id);
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- recurrence_stop: ends the series from p_from_day. Open occurrences from that day go to the recycle bin;
-- completed ones stay. Occurrences that other tasks wait for need p_remove_dependencies (asked in the UI).
-- ---------------------------------------------------------------------------
create or replace function public.recurrence_stop(
  p_rule_id uuid, p_from_day date, p_expected_version bigint, p_remove_dependencies boolean, p_operation_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('rule_id', p_rule_id, 'from', p_from_day, 'v', p_expected_version, 'rm', p_remove_dependencies);
  v_done uuid;
  o public.recurrence_rules;
  v_dependents integer;
  v_count integer;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'recurrence_stop', v_payload);
  if v_done is not null then return 0; end if;
  select * into o from public.recurrence_rules where id = p_rule_id for update;
  if not found or o.owner_id <> v_uid then raise exception 'series not found' using errcode = 'MK404'; end if;
  if o.replaced_by is not null or o.stopped_at is not null then
    raise exception 'series was changed or stopped' using errcode = 'MK422';
  end if;
  if p_expected_version is null or o.version <> p_expected_version then
    raise exception 'series changed elsewhere' using errcode = 'MK409', detail = o.version::text;
  end if;
  if p_from_day is null then raise exception 'day required' using errcode = 'MK400'; end if;

  select count(*) into v_dependents
  from public.task_dependencies d
  join public.tasks pre on pre.id = d.depends_on_id
  join public.tasks dep on dep.id = d.task_id
  where pre.recurrence_id = o.id and pre.occurrence_key >= p_from_day and pre.status <> 'completed'
    and pre.deleted_at is null and dep.deleted_at is null;
  if v_dependents > 0 and not coalesce(p_remove_dependencies, false) then
    raise exception 'other tasks depend on this series' using errcode = 'MK428', detail = v_dependents::text;
  end if;

  delete from public.task_dependencies d using public.tasks pre
  where pre.id = d.depends_on_id and pre.recurrence_id = o.id and pre.occurrence_key >= p_from_day
    and pre.status <> 'completed' and pre.deleted_at is null;

  with gone as (
    update public.tasks set deleted_at = now()
    where recurrence_id = o.id and occurrence_key >= p_from_day and status <> 'completed' and deleted_at is null
    returning id
  ), hist as (
    insert into public.task_history (task_id, actor_id, event_type, local_day, operation_id)
    select id, v_uid, 'deleted', private.user_local_day(v_uid), p_operation_id from gone
  )
  select count(*) into v_count from gone;

  update public.recurrence_rules set stopped_at = now(), until_date = greatest(p_from_day - 1, anchor_local - 1), max_count = null
  where id = o.id;
  perform private.idempotency_store(v_uid, p_operation_id, 'recurrence_stop', v_payload, o.id);
  return v_count;
end;
$$;

-- Creates the occurrences that came due since the last visit (called by the app on load).
create or replace function public.recurrence_catch_up()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_total integer := 0;
  v_id uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  for v_id in
    select id from public.recurrence_rules where owner_id = v_uid and stopped_at is null and replaced_by is null
  loop
    v_total := v_total + private.materialize_rule(v_id);
  end loop;
  return v_total;
end;
$$;

-- ---------------------------------------------------------------------------
-- Dependencies
-- ---------------------------------------------------------------------------

-- Replaces the prerequisites of a task. A cycle is rejected (MK423) with the offending task id in detail.
create or replace function public.dependency_set(p_task_id uuid, p_prerequisites uuid[], p_operation_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('task', p_task_id, 'pre', p_prerequisites);
  v_done uuid;
  v_pre uuid[] := coalesce(array(select distinct x from unnest(p_prerequisites) x where x is not null), '{}');
  v_cycle uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'dependency_set', v_payload);
  if v_done is not null then return cardinality(v_pre); end if;
  if cardinality(v_pre) > 20 then raise exception 'too many prerequisites' using errcode = 'MK422'; end if;

  -- One dependency change per user at a time, so two parallel requests cannot create a cycle together.
  perform pg_advisory_xact_lock(hashtextextended('deps:' || v_uid::text, 0));
  perform private.lock_own_task(p_task_id, v_uid, null, false);
  if p_task_id = any (v_pre) then
    raise exception 'a task cannot depend on itself' using errcode = 'MK423', detail = p_task_id::text;
  end if;
  -- Another user's task looks exactly like a missing one.
  if exists (
    select 1 from unnest(v_pre) x
    where not exists (select 1 from public.tasks t where t.id = x and t.owner_id = v_uid and t.deleted_at is null)
  ) then
    raise exception 'task not found' using errcode = 'MK404';
  end if;

  -- Cycle: some new prerequisite already (directly or indirectly) depends on p_task_id.
  with recursive chain (start_id, id) as (
    select x, x from unnest(v_pre) x
    union
    select c.start_id, d.depends_on_id
    from chain c join public.task_dependencies d on d.task_id = c.id
  )
  select start_id into v_cycle from chain where id = p_task_id limit 1;
  if v_cycle is not null then
    raise exception 'circular dependency' using errcode = 'MK423', detail = v_cycle::text;
  end if;

  delete from public.task_dependencies where task_id = p_task_id and not (depends_on_id = any (v_pre));
  insert into public.task_dependencies (task_id, depends_on_id, owner_id)
  select p_task_id, x, v_uid from unnest(v_pre) x
  on conflict do nothing;
  perform private.idempotency_store(v_uid, p_operation_id, 'dependency_set', v_payload, p_task_id);
  return cardinality(v_pre);
end;
$$;

-- List helper: subtask counts and prerequisites for a page of tasks. SECURITY INVOKER (RLS applies).
create or replace function public.task_meta(p_ids uuid[])
returns table (task_id uuid, subtasks_total integer, subtasks_done integer, prerequisites jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  select t.id,
    (select count(*)::integer from public.tasks s where s.parent_id = t.id and s.deleted_at is null),
    (select count(*)::integer from public.tasks s where s.parent_id = t.id and s.deleted_at is null and s.status = 'completed'),
    coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'status', p.status) order by p.created_at)
      from public.task_dependencies d join public.tasks p on p.id = d.depends_on_id
      where d.task_id = t.id and p.deleted_at is null
    ), '[]'::jsonb)
  from public.tasks t
  where t.id = any (p_ids) and t.owner_id = auth.uid()
  limit 200;
$$;

-- ---------------------------------------------------------------------------
-- task_save (replaced): adds subtasks. parent_id is set on create only.
-- Saving an occurrence marks it as edited on its own, so series edits skip it.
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
      -- Same owner only, one level deep. Another user's task looks like a missing one.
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
      owner_id, created_by, title, description, category_id, status, urgency, importance,
      due_date, due_at, scheduled_start, scheduled_end, duration_minutes, timezone, completed_at, parent_id
    ) values (
      v_uid, v_uid,
      btrim(coalesce(p_fields ->> 'title', '')),
      nullif(btrim(coalesce(p_fields ->> 'description', '')), ''),
      v_category, v_status,
      (p_fields ->> 'urgency')::smallint, (p_fields ->> 'importance')::smallint,
      (p_fields ->> 'due_date')::date, (p_fields ->> 'due_at')::timestamptz,
      (p_fields ->> 'scheduled_start')::timestamptz, (p_fields ->> 'scheduled_end')::timestamptz,
      (p_fields ->> 'duration_minutes')::integer, p_fields ->> 'timezone',
      case when v_status = 'completed' then now() end,
      v_parent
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
        else null end,
      occurrence_detached = v_old.recurrence_id is not null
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
-- task_delete (replaced): a task that other open tasks wait for is deleted only after the user
-- confirmed removing those dependencies (MK428 carries how many tasks wait for it).
-- ---------------------------------------------------------------------------
drop function public.task_delete(uuid, bigint, uuid);
create function public.task_delete(p_id uuid, p_expected_version bigint, p_operation_id uuid, p_remove_dependencies boolean default false)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_done uuid;
  v_new public.tasks;
  v_dependents integer;
  v_payload jsonb := jsonb_build_object('id', p_id, 'v', p_expected_version, 'rm', coalesce(p_remove_dependencies, false));
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'task_delete', v_payload);
  if v_done is not null then
    select * into v_new from public.tasks where id = v_done and owner_id = v_uid;
    return v_new;
  end if;
  perform private.lock_own_task(p_id, v_uid, p_expected_version, false);
  select count(*) into v_dependents
  from public.task_dependencies d join public.tasks t on t.id = d.task_id
  where d.depends_on_id = p_id and t.deleted_at is null;
  if v_dependents > 0 then
    if not coalesce(p_remove_dependencies, false) then
      raise exception 'other tasks depend on this task' using errcode = 'MK428', detail = v_dependents::text;
    end if;
    delete from public.task_dependencies where depends_on_id = p_id;
  end if;
  update public.tasks set deleted_at = now() where id = p_id returning * into v_new;
  insert into public.task_history (task_id, actor_id, event_type, local_day, operation_id)
  values (p_id, v_uid, 'deleted', private.user_local_day(v_uid), p_operation_id);
  perform private.idempotency_store(v_uid, p_operation_id, 'task_delete', v_payload, p_id);
  return v_new;
end;
$$;

-- ---------------------------------------------------------------------------
-- search_tasks (replaced, same signature): subtasks are shown inside their parent, not in the main list.
-- The recycle bin still lists deleted subtasks.
-- ---------------------------------------------------------------------------
create or replace function public.search_tasks(
  p_query text default null,
  p_category uuid default null,
  p_status text default null,
  p_date text default null,
  p_today date default null,
  p_deleted boolean default false,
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
    v_pattern := '%' || replace(replace(replace(btrim(left(p_query, 100)), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
  select t.* from public.tasks t
  where t.owner_id = auth.uid()
    and (case when p_deleted then t.deleted_at is not null and t.deleted_at >= now() - interval '30 days'
              else t.deleted_at is null and t.parent_id is null end)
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

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
revoke all on public.recurrence_rules, public.task_dependencies from anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant select on public.recurrence_rules to authenticated;    -- writes only through RPCs
grant select on public.task_dependencies to authenticated;   -- writes only through dependency_set

alter table public.recurrence_rules enable row level security;
alter table public.task_dependencies enable row level security;

create policy recurrence_rules_select_own on public.recurrence_rules
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy task_dependencies_select_own on public.task_dependencies
  for select to authenticated using ((select auth.uid()) = owner_id);

revoke all on function public.recurrence_create(jsonb, jsonb, uuid, bigint, uuid) from public, anon;
revoke all on function public.recurrence_update_future(uuid, date, jsonb, jsonb, bigint, uuid) from public, anon;
revoke all on function public.recurrence_stop(uuid, date, bigint, boolean, uuid) from public, anon;
revoke all on function public.recurrence_catch_up() from public, anon;
revoke all on function public.dependency_set(uuid, uuid[], uuid) from public, anon;
revoke all on function public.task_meta(uuid[]) from public, anon;
revoke all on function public.task_delete(uuid, bigint, uuid, boolean) from public, anon;
grant execute on function public.recurrence_create(jsonb, jsonb, uuid, bigint, uuid) to authenticated;
grant execute on function public.recurrence_update_future(uuid, date, jsonb, jsonb, bigint, uuid) to authenticated;
grant execute on function public.recurrence_stop(uuid, date, bigint, boolean, uuid) to authenticated;
grant execute on function public.recurrence_catch_up() to authenticated;
grant execute on function public.dependency_set(uuid, uuid[], uuid) to authenticated;
grant execute on function public.task_meta(uuid[]) to authenticated;
grant execute on function public.task_delete(uuid, bigint, uuid, boolean) to authenticated;
