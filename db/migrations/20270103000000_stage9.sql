-- Stage 9: progress, weekly summary, active days and one reminder inside the app (PRD FR11, FR14).

-- ---------------------------------------------------------------------------
-- Active days. Kept apart from task_history, which goes with a purged task, so that the personal best stays.
-- Active = a task or an event was created, edited or completed, or a plan was approved. Opening a screen is not.
-- ---------------------------------------------------------------------------
create table public.active_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  primary key (user_id, day)
);
insert into public.active_days (user_id, day)
select distinct actor_id, local_day from public.task_history
where actor_id is not null and event_type in ('created', 'updated', 'rescheduled', 'completed')
union
select user_id, (created_at at time zone private.user_timezone(user_id))::date from public.calendar_events;

create function private.active_by_task()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.actor_id is not null and new.event_type in ('created', 'updated', 'rescheduled', 'completed') then
    insert into public.active_days values (new.actor_id, new.local_day) on conflict do nothing;
  end if;
  return null;
end;
$$;
create trigger task_history_active after insert on public.task_history
  for each row execute function private.active_by_task();

create function private.active_now()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null then
    insert into public.active_days values (auth.uid(), private.user_local_day(auth.uid())) on conflict do nothing;
  end if;
  return null;
end;
$$;
create trigger calendar_events_active after insert or update on public.calendar_events
  for each row execute function private.active_now();
-- A task of a group has no history of its own until someone takes it.
create trigger shared_tasks_created_active after insert on public.shared_tasks
  for each row execute function private.active_now();
create trigger shared_tasks_edited_active after update on public.shared_tasks
  for each row when (
    (new.title, new.description, new.due_date, new.list_id) is distinct from (old.title, old.description, old.due_date, old.list_id)
    or (new.completed_at is not null and old.completed_at is null))
  execute function private.active_now();

-- ---------------------------------------------------------------------------
-- The tasks that were planned for a period. A task that was postponed out of it stays in the calculation.
-- Planned = the day of the task, or its last day when it has no other. done = by the end of the period.
-- ---------------------------------------------------------------------------
create function public.progress_tasks(p_from date, p_to date)
returns table (id uuid, category_id uuid, day date, done boolean)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, private.user_timezone(auth.uid()) as tz),
  days as (
    select t.id, coalesce(t.scheduled_date, (t.scheduled_start at time zone me.tz)::date, t.due_date, (t.due_at at time zone me.tz)::date) as day
    from public.tasks t, me where t.owner_id = me.uid
    union all
    select h.task_id, private.when_day(h.old_schedule, me.tz)
    from public.task_history h join public.tasks t on t.id = h.task_id, me
    where t.owner_id = me.uid and h.postponed and h.reversed_at is null
  )
  select t.id, t.category_id, max(d.day), coalesce((t.completed_at at time zone (select tz from me))::date <= p_to, false)
  from days d join public.tasks t on t.id = d.id
  where d.day between p_from and p_to and t.deleted_at is null and t.parent_id is null
  group by t.id;
$$;

create function public.progress_postponed(p_from date, p_to date)
returns table (id uuid, title text, times integer)
language sql stable security definer set search_path = '' as $$
  select t.id, t.title, count(*)::integer
  from public.task_history h join public.tasks t on t.id = h.task_id
  where t.owner_id = auth.uid() and t.deleted_at is null and t.parent_id is null
    and h.postponed and h.reversed_at is null and h.local_day between p_from and p_to
  group by t.id order by count(*) desc, max(h.created_at) desc, t.id;
$$;

-- ---------------------------------------------------------------------------
-- One summary for a week. A new one replaces it.
-- ---------------------------------------------------------------------------
create table public.weekly_summaries (
  user_id uuid not null references auth.users (id) on delete cascade,
  week_start date not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  primary key (user_id, week_start)
);
create function public.summary_store(p_week date, p_payload jsonb)
returns void
language sql security definer set search_path = '' as $$
  insert into public.weekly_summaries (user_id, week_start, payload) values (auth.uid(), p_week, p_payload)
  on conflict (user_id, week_start) do update set payload = excluded.payload, created_at = now();
$$;
create function public.summary_delete(p_week date)
returns void
language sql security definer set search_path = '' as $$
  delete from public.weekly_summaries where user_id = auth.uid() and week_start = p_week;
$$;

-- ---------------------------------------------------------------------------
-- A reminder 15 minutes before. The row is what makes it appear once, also with several open tabs.
-- Another hour is another reminder.
-- ---------------------------------------------------------------------------
alter table public.preferences add column reminders_enabled boolean not null default true;
grant update (reminders_enabled) on public.preferences to authenticated;

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  task_id uuid references public.tasks (id) on delete cascade,
  event_id uuid references public.calendar_events (id) on delete cascade,
  starts_at timestamptz not null,
  shown_at timestamptz not null default now(),
  constraint reminders_one_item check (num_nonnulls(task_id, event_id) = 1)
);
create unique index reminders_task_once on public.reminders (task_id, starts_at) where task_id is not null;
create unique index reminders_event_once on public.reminders (event_id, starts_at) where event_id is not null;
create index reminders_user on public.reminders (user_id, shown_at desc);

-- What starts in the next day, or has just begun. shown: it was already reminded of.
create function public.reminders_next()
returns table (kind text, id uuid, title text, starts_at timestamptz, shown boolean)
language sql stable security definer set search_path = '' as $$
  select x.*, exists (select 1 from public.reminders r where coalesce(r.task_id, r.event_id) = x.id and r.starts_at = x.starts_at)
  from (
    select 'task', t.id, t.title, t.scheduled_start from public.tasks t
    where t.owner_id = auth.uid() and t.deleted_at is null and t.parent_id is null and t.completed_at is null
    union all
    select 'event', e.id, e.title, e.starts_at from public.calendar_events e
    where e.user_id = auth.uid() and e.completed_at is null
  ) as x (kind, id, title, starts_at)
  where x.starts_at > now() - interval '5 minutes' and x.starts_at <= now() + interval '1 day'
    and (select reminders_enabled from public.preferences where user_id = auth.uid())
  order by x.starts_at, x.id;
$$;

-- true: this browser shows it. The time and the state are checked again here. 10 seconds of grace for the clock.
create function public.reminder_claim(p_kind text, p_id uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz;
begin
  select n.starts_at into v_at from public.reminders_next() n
  where n.kind = p_kind and n.id = p_id and not n.shown and n.starts_at > now() and n.starts_at <= now() + interval '15 minutes 10 seconds';
  if not found then return false; end if;
  insert into public.reminders (user_id, task_id, event_id, starts_at)
  values (auth.uid(), case when p_kind = 'task' then p_id end, case when p_kind = 'event' then p_id end, v_at)
  on conflict do nothing;
  return found;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
alter table public.active_days enable row level security;
alter table public.weekly_summaries enable row level security;
alter table public.reminders enable row level security;
create policy active_days_own on public.active_days for select to authenticated using ((select auth.uid()) = user_id);
create policy weekly_summaries_own on public.weekly_summaries for select to authenticated using ((select auth.uid()) = user_id);
create policy reminders_own on public.reminders for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.active_days, public.weekly_summaries, public.reminders from public, anon, authenticated;
grant select on public.active_days, public.weekly_summaries, public.reminders to authenticated;

revoke all on function private.active_by_task() from public, anon, authenticated;
revoke all on function private.active_now() from public, anon, authenticated;
revoke all on function public.progress_tasks(date, date) from public, anon;
revoke all on function public.progress_postponed(date, date) from public, anon;
revoke all on function public.summary_store(date, jsonb) from public, anon;
revoke all on function public.summary_delete(date) from public, anon;
revoke all on function public.reminders_next() from public, anon;
revoke all on function public.reminder_claim(text, uuid) from public, anon;
grant execute on function public.progress_tasks(date, date) to authenticated;
grant execute on function public.progress_postponed(date, date) to authenticated;
grant execute on function public.summary_store(date, jsonb) to authenticated;
grant execute on function public.summary_delete(date) to authenticated;
grant execute on function public.reminders_next() to authenticated;
grant execute on function public.reminder_claim(text, uuid) to authenticated;
