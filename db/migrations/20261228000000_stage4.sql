-- Stage 4: calendar events and available hours.
-- Sources: PRD FR05, architecture.md 6. Tasks appear in the calendar from their own row (scheduled_date / scheduled_start).

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200 and title = btrim(title)),
  description text check (description is null or char_length(description) <= 5000),
  category_id uuid references public.categories (id) on delete set null,
  start_date date,  -- whole days, both included
  end_date date,
  starts_at timestamptz,
  ends_at timestamptz,
  timezone text not null check (public.is_valid_timezone(timezone)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1,
  constraint events_days_or_hours check (
    (start_date is not null and end_date is not null and starts_at is null and ends_at is null)
    or (start_date is null and end_date is null and starts_at is not null and ends_at is not null)),
  constraint events_order check (
    (start_date is null or end_date between start_date and start_date + 366)
    and (starts_at is null or (ends_at > starts_at and ends_at <= starts_at + interval '366 days')))
);
create index calendar_events_hours on public.calendar_events (user_id, starts_at, ends_at);
create index calendar_events_days on public.calendar_events (user_id, start_date, end_date);
create index calendar_events_category on public.calendar_events (category_id);
create trigger calendar_events_touch before update on public.calendar_events
  for each row execute function public.touch_row();

-- weekday: 0 = Sunday. Breaks and personal time are taken out of the available hours.
create table public.availability (
  user_id uuid not null references auth.users (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  kind text not null check (kind in ('available', 'break', 'personal')),
  start_local time not null,
  end_local time not null,
  primary key (user_id, weekday, kind, start_local),
  constraint availability_order check (end_local > start_local)
);

-- ---------------------------------------------------------------------------
-- event_save / event_delete
-- ---------------------------------------------------------------------------
create function public.event_save(p_id uuid, p_fields jsonb, p_expected_version bigint, p_operation_id uuid)
returns public.calendar_events
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('id', p_id, 'fields', p_fields, 'v', p_expected_version);
  v_done uuid;
  v_old public.calendar_events;
  v_new public.calendar_events;
  v_category uuid := nullif(p_fields ->> 'category_id', '')::uuid;
  v_tz text;
  v_day date;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'event_save', v_payload);
  if v_done is not null then
    select * into v_new from public.calendar_events where id = v_done and user_id = v_uid;
    return v_new;
  end if;
  if v_category is not null and not exists (
    select 1 from public.categories where id = v_category and user_id = v_uid and archived_at is null
  ) then
    raise exception 'category not found' using errcode = 'MK404';
  end if;
  if p_id is not null then
    -- Another user's event looks exactly like a missing one.
    select * into v_old from public.calendar_events where id = p_id and user_id = v_uid for update;
    if not found then raise exception 'event not found' using errcode = 'MK404'; end if;
    if p_expected_version is null then raise exception 'expected version required' using errcode = 'MK400'; end if;
    if v_old.version <> p_expected_version then raise exception 'event changed elsewhere' using errcode = 'MK409'; end if;
  end if;

  v_new := jsonb_populate_record(v_old, jsonb_build_object(
    'title', btrim(coalesce(p_fields ->> 'title', '')),
    'description', nullif(btrim(coalesce(p_fields ->> 'description', '')), ''),
    'category_id', v_category,
    'start_date', p_fields ->> 'start_date', 'end_date', p_fields ->> 'end_date',
    'starts_at', p_fields ->> 'starts_at', 'ends_at', p_fields ->> 'ends_at',
    'timezone', p_fields ->> 'timezone'));
  -- A new day starts from today, as for tasks. A day that passed since may stay.
  v_tz := private.user_timezone(v_uid);
  v_day := coalesce(v_new.start_date, (v_new.starts_at at time zone v_tz)::date);
  if v_day < private.user_local_day(v_uid)
    and v_day is distinct from coalesce(v_old.start_date, (v_old.starts_at at time zone v_tz)::date)
  then
    raise exception 'the date is in the past' using errcode = 'MK426';
  end if;

  if p_id is null then
    insert into public.calendar_events (user_id, title, description, category_id, start_date, end_date, starts_at, ends_at, timezone)
    values (v_uid, v_new.title, v_new.description, v_new.category_id, v_new.start_date, v_new.end_date, v_new.starts_at, v_new.ends_at, v_new.timezone)
    returning * into v_new;
  else
    update public.calendar_events set
      title = v_new.title, description = v_new.description, category_id = v_new.category_id,
      start_date = v_new.start_date, end_date = v_new.end_date, starts_at = v_new.starts_at, ends_at = v_new.ends_at, timezone = v_new.timezone
    where id = p_id returning * into v_new;
  end if;
  perform private.idempotency_store(v_uid, p_operation_id, 'event_save', v_payload, v_new.id);
  return v_new;
end;
$$;

-- Deleting an event that is already gone is fine.
create function public.event_delete(p_id uuid, p_expected_version bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_version bigint;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select version into v_version from public.calendar_events where id = p_id and user_id = auth.uid() for update;
  if v_version <> p_expected_version then raise exception 'event changed elsewhere' using errcode = 'MK409'; end if;
  delete from public.calendar_events where id = p_id and user_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------------
-- availability_save: replaces the whole week
-- ---------------------------------------------------------------------------
create function public.availability_save(p_rows jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  perform 1 from public.preferences where user_id = v_uid for update; -- two windows saving at once
  delete from public.availability where user_id = v_uid;
  insert into public.availability (user_id, weekday, kind, start_local, end_local)
  select v_uid, x.weekday, x.kind, x.start, x."end"
  from jsonb_to_recordset(p_rows) x(weekday smallint, kind text, start time, "end" time);
end;
$$;

-- ---------------------------------------------------------------------------
-- recurrence_planned: later times of the user's series, which do not exist as tasks yet
-- ---------------------------------------------------------------------------
create function public.recurrence_planned(p_from date, p_to date)
returns table (rule_id uuid, task_id uuid, day date, start_time text, duration_minutes integer, title text, category_id uuid)
language sql stable security definer set search_path = '' as $$
  select r.id,
    (select t.id from public.tasks t where t.recurrence_id = r.id and t.deleted_at is null order by t.occurrence_key desc limit 1),
    d.day, r.template ->> 'time', (r.template ->> 'duration_minutes')::integer, r.template ->> 'title',
    (select c.id from public.categories c where c.id = (r.template ->> 'category_id')::uuid and c.archived_at is null)
  from public.recurrence_rules r, private.rule_days(r, p_to) d
  where r.owner_id = auth.uid() and r.stopped_at is null and r.replaced_by is null
    and r.start_date <= p_to and p_to <= p_from + 62
    and d.day >= p_from and d.day > r.generated_until and (r.max_count is null or d.n <= r.max_count)
$$;

-- ---------------------------------------------------------------------------
-- category_delete: events move to "כללי" too
-- ---------------------------------------------------------------------------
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
  update public.calendar_events set category_id = v_general where user_id = v_uid and category_id = p_id;
  update public.categories set archived_at = now() where id = p_id;
  return v_moved;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
revoke all on public.calendar_events, public.availability from anon, authenticated;
grant select on public.calendar_events, public.availability to authenticated; -- writes only through the functions
alter table public.calendar_events enable row level security;
alter table public.availability enable row level security;
create policy calendar_events_select_own on public.calendar_events
  for select to authenticated using ((select auth.uid()) = user_id);
create policy availability_select_own on public.availability
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on function public.event_save(uuid, jsonb, bigint, uuid) from public, anon;
revoke all on function public.event_delete(uuid, bigint) from public, anon;
revoke all on function public.availability_save(jsonb) from public, anon;
revoke all on function public.recurrence_planned(date, date) from public, anon;
grant execute on function public.event_save(uuid, jsonb, bigint, uuid) to authenticated;
grant execute on function public.event_delete(uuid, bigint) to authenticated;
grant execute on function public.availability_save(jsonb) to authenticated;
grant execute on function public.recurrence_planned(date, date) to authenticated;
