-- Stage 6: mood and load, proposals for the day, and which schedule changes count as a postponement.
-- Sources: PRD FR07, FR08, FR12; architecture.md 6, 9, 10. A proposal changes nothing until the user approves it.

-- ---------------------------------------------------------------------------
-- Mood and load
-- ---------------------------------------------------------------------------
create table public.mood_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  mood smallint check (mood between 1 and 5),  -- 5 = great
  load smallint check (load between 1 and 5),  -- 5 = very loaded
  local_day date not null,
  created_at timestamptz not null default now(),
  constraint mood_checks_not_empty check (mood is not null or load is not null)
);
create index mood_checks_user on public.mood_checks (user_id, created_at desc, id desc);

create function public.mood_save(p_mood integer, p_load integer)
returns public.mood_checks
language plpgsql security definer set search_path = '' as $$
declare v public.mood_checks;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  insert into public.mood_checks (user_id, mood, load, local_day, created_at)
  values (auth.uid(), p_mood, p_load, private.user_local_day(auth.uid()), clock_timestamp()) returning * into v;
  return v;
end;
$$;

-- p_id null = the whole history.
create function public.mood_delete(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  delete from public.mood_checks where user_id = auth.uid() and (p_id is null or id = p_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Postponements (FR08): "when" moved to a later local day, or to no day. One rule for every way of changing a task.
-- ---------------------------------------------------------------------------
create function private.when_day(p jsonb, p_tz text)
returns date
language sql stable set search_path = '' as $$
  select coalesce((p ->> 'scheduled_date')::date, ((p ->> 'scheduled_start')::timestamptz at time zone p_tz)::date);
$$;

create function private.is_postponement(p_old jsonb, p_new jsonb, p_tz text)
returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.when_day(p_new, p_tz) > private.when_day(p_old, p_tz), private.when_day(p_old, p_tz) is not null and private.when_day(p_new, p_tz) is null);
$$;

alter table public.task_history add column postponed boolean not null default false;
update public.task_history set postponed = private.is_postponement(old_schedule, new_schedule, private.user_timezone(actor_id))
where event_type = 'rescheduled';

create function private.mark_postponement()
returns trigger
language plpgsql set search_path = '' as $$
declare v_tz text := private.user_timezone(new.actor_id);
begin
  if new.event_type <> 'rescheduled' then return new; end if;
  new.postponed := private.is_postponement(new.old_schedule, new.new_schedule, v_tz);
  -- Back to the day it was on, or earlier, on the same day: it was not postponed after all.
  if private.when_day(new.new_schedule, v_tz) is not null then
    update public.task_history h set reversed_at = now()
    where h.task_id = new.task_id and h.local_day = new.local_day and h.postponed and h.reversed_at is null
      and private.when_day(h.old_schedule, v_tz) >= private.when_day(new.new_schedule, v_tz);
  end if;
  return new;
end;
$$;
create trigger task_history_postponed before insert on public.task_history
  for each row execute function private.mark_postponement();
create index task_history_postponed_task on public.task_history (task_id) where postponed and reversed_at is null;

-- ---------------------------------------------------------------------------
-- Changes only when a task is planned, with its version checked. Used by an approved plan.
-- p_item: {"id", "version", "scheduled_date" or "scheduled_start" + "scheduled_end", "duration_minutes" (only when it changes)}
-- ---------------------------------------------------------------------------
create function private.reschedule(p_uid uuid, p_item jsonb, p_operation_id uuid)
returns public.tasks
language plpgsql set search_path = '' as $$
declare
  v_old public.tasks;
  v_new public.tasks;
begin
  if p_item ->> 'version' is null then raise exception 'expected version required' using errcode = 'MK400'; end if;
  v_old := private.lock_own_task((p_item ->> 'id')::uuid, p_uid, (p_item ->> 'version')::bigint, false);
  if v_old.status = 'completed' then raise exception 'task is completed' using errcode = 'MK409'; end if;
  update public.tasks set
    scheduled_date = (p_item ->> 'scheduled_date')::date,
    scheduled_start = (p_item ->> 'scheduled_start')::timestamptz,
    scheduled_end = (p_item ->> 'scheduled_end')::timestamptz,
    duration_minutes = coalesce((p_item ->> 'duration_minutes')::integer, v_old.duration_minutes),
    timezone = private.user_timezone(p_uid),
    occurrence_detached = v_old.recurrence_id is not null or v_old.parent_id is not null
  where id = v_old.id returning * into v_new;
  insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day, operation_id)
  values (v_new.id, p_uid,
    case when private.schedule_of(v_old) is distinct from private.schedule_of(v_new) then 'rescheduled' else 'updated' end,
    private.schedule_of(v_old), private.schedule_of(v_new), private.user_local_day(p_uid), p_operation_id);
  perform private.refuse_past(v_old, v_new);
  return v_new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Proposals for a day: task ids and versions, hours and short reasons. The names are read from the tasks themselves.
-- ---------------------------------------------------------------------------
create table public.ai_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  origin text not null check (origin in ('asked', 'morning')),
  target_day date not null,
  payload jsonb check (payload is null or jsonb_typeof(payload) = 'object'), -- null: the morning proposal did not arrive
  state text not null default 'open' check (state in ('open', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1
);
create index ai_proposals_user on public.ai_proposals (user_id, target_day, created_at desc);
-- One proposal each morning, also with two open tabs.
create unique index ai_proposals_one_morning on public.ai_proposals (user_id, target_day) where origin = 'morning';
create trigger ai_proposals_touch before update on public.ai_proposals
  for each row execute function public.touch_row();

-- The newest proposal for a day replaces the earlier open ones.
create function public.plan_store(p_day date, p_payload jsonb)
returns public.ai_proposals
language plpgsql security definer set search_path = '' as $$
declare v public.ai_proposals;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  update public.ai_proposals set state = 'rejected' where user_id = auth.uid() and target_day = p_day and state = 'open';
  insert into public.ai_proposals (user_id, origin, target_day, payload) values (auth.uid(), 'asked', p_day, p_payload) returning * into v;
  return v;
end;
$$;

-- True only for the first call of the day.
create function public.morning_claim()
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  insert into public.ai_proposals (user_id, origin, target_day) values (auth.uid(), 'morning', private.user_local_day(auth.uid()))
  on conflict (user_id, target_day) where origin = 'morning' do nothing;
  return found;
end;
$$;

create function public.morning_store(p_payload jsonb)
returns public.ai_proposals
language plpgsql security definer set search_path = '' as $$
declare v public.ai_proposals;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  update public.ai_proposals set payload = p_payload
  where user_id = auth.uid() and origin = 'morning' and target_day = private.user_local_day(auth.uid()) and payload is null and state = 'open'
  returning * into v;
  if not found then raise exception 'no morning proposal' using errcode = 'MK404'; end if;
  return v;
end;
$$;

create function public.plan_reject(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  update public.ai_proposals set state = 'rejected' where id = p_id and user_id = auth.uid() and state = 'open';
end;
$$;

-- Only the chosen tasks are planned, all of them or none. The server checks hours and collisions right before this.
create function public.plan_approve(p_id uuid, p_items jsonb, p_operation_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('id', p_id, 'items', p_items);
  v public.ai_proposals;
  x jsonb;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v from public.ai_proposals where id = p_id and user_id = v_uid for update;
  if not found then raise exception 'proposal not found' using errcode = 'MK404'; end if;
  if private.idempotency_check(v_uid, p_operation_id, 'plan_approve', v_payload) is not null then return; end if;
  if v.state <> 'open' then raise exception 'proposal is closed' using errcode = 'MK409'; end if;
  for x in select value from jsonb_array_elements(p_items) loop
    if not exists (select 1 from jsonb_array_elements(v.payload -> 'items') i where i ->> 'taskId' = x ->> 'id') then
      raise exception 'task is not in the proposal' using errcode = 'MK400';
    end if;
    perform private.reschedule(v_uid, x, p_operation_id);
  end loop;
  -- Planning again is what is offered instead of postponing, so it is not counted as one.
  update public.task_history set postponed = false where operation_id = p_operation_id and actor_id = v_uid;
  update public.ai_proposals set state = 'approved' where id = p_id;
  perform private.idempotency_store(v_uid, p_operation_id, 'plan_approve', v_payload, p_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Breaking a task into small steps: the approved steps become subtasks together, or none does.
-- ---------------------------------------------------------------------------
create function public.task_add_steps(p_id uuid, p_titles jsonb, p_minutes integer, p_expected_version bigint, p_operation_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('id', p_id, 'titles', p_titles, 'minutes', p_minutes, 'v', p_expected_version);
  v public.tasks;
  v_titles text[] := private.subtask_titles(p_titles);
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if private.idempotency_check(v_uid, p_operation_id, 'task_add_steps', v_payload) is not null then return; end if;
  if p_expected_version is null then raise exception 'expected version required' using errcode = 'MK400'; end if;
  v := private.lock_own_task(p_id, v_uid, p_expected_version, false);
  if v.parent_id is not null then raise exception 'a subtask cannot have subtasks' using errcode = 'MK422'; end if;
  if (select count(*) from public.tasks where parent_id = p_id and deleted_at is null) + cardinality(v_titles) > 50 then
    raise exception 'too many subtasks' using errcode = 'MK422';
  end if;
  perform private.add_subtasks(v, v_titles);
  if p_minutes is not null then
    perform private.reschedule(v_uid, jsonb_build_object('id', p_id, 'version', p_expected_version, 'duration_minutes', p_minutes,
      'scheduled_date', v.scheduled_date, 'scheduled_start', v.scheduled_start,
      'scheduled_end', v.scheduled_start + make_interval(mins => p_minutes)), p_operation_id);
  end if;
  perform private.idempotency_store(v_uid, p_operation_id, 'task_add_steps', v_payload, p_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
revoke all on public.mood_checks, public.ai_proposals from anon, authenticated;
grant select on public.mood_checks, public.ai_proposals to authenticated; -- writes only through the functions
alter table public.mood_checks enable row level security;
alter table public.ai_proposals enable row level security;
create policy mood_checks_select_own on public.mood_checks for select to authenticated using ((select auth.uid()) = user_id);
create policy ai_proposals_select_own on public.ai_proposals for select to authenticated using ((select auth.uid()) = user_id);

revoke all on function private.when_day(jsonb, text) from public, anon, authenticated;
revoke all on function private.is_postponement(jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function private.mark_postponement() from public, anon, authenticated;
revoke all on function private.reschedule(uuid, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.mood_save(integer, integer) from public, anon;
revoke all on function public.mood_delete(uuid) from public, anon;
revoke all on function public.plan_store(date, jsonb) from public, anon;
revoke all on function public.morning_claim() from public, anon;
revoke all on function public.morning_store(jsonb) from public, anon;
revoke all on function public.plan_reject(uuid) from public, anon;
revoke all on function public.plan_approve(uuid, jsonb, uuid) from public, anon;
revoke all on function public.task_add_steps(uuid, jsonb, integer, bigint, uuid) from public, anon;
grant execute on function public.mood_save(integer, integer) to authenticated;
grant execute on function public.mood_delete(uuid) to authenticated;
grant execute on function public.plan_store(date, jsonb) to authenticated;
grant execute on function public.morning_claim() to authenticated;
grant execute on function public.morning_store(jsonb) to authenticated;
grant execute on function public.plan_reject(uuid) to authenticated;
grant execute on function public.plan_approve(uuid, jsonb, uuid) to authenticated;
grant execute on function public.task_add_steps(uuid, jsonb, integer, bigint, uuid) to authenticated;
