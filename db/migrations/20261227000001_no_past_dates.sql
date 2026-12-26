-- Dates are chosen from today on (PRD FR02). A day that passed since it was chosen may stay as it is.

create function private.refuse_past(p_old public.tasks, p_new public.tasks)
returns void
language plpgsql stable set search_path = '' as $$
declare
  v_tz text := private.user_timezone(p_new.owner_id);
  v_today date := private.user_local_day(p_new.owner_id);
  v_when date := coalesce(p_new.scheduled_date, (p_new.scheduled_start at time zone v_tz)::date);
  v_due date := coalesce(p_new.due_date, (p_new.due_at at time zone v_tz)::date);
begin
  if (v_when < v_today and v_when is distinct from coalesce(p_old.scheduled_date, (p_old.scheduled_start at time zone v_tz)::date))
    or (v_due < v_today and v_due is distinct from coalesce(p_old.due_date, (p_old.due_at at time zone v_tz)::date))
  then
    raise exception 'the date is in the past' using errcode = 'MK426';
  end if;
end;
$$;
revoke all on function private.refuse_past(public.tasks, public.tasks) from public, anon, authenticated;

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

  perform private.refuse_past(v_old, v_new);
  perform private.idempotency_store(v_uid, p_operation_id, 'task_save',
    jsonb_build_object('id', p_id, 'fields', p_fields, 'v', p_expected_version), v_new.id);
  return v_new;
end;
$$;

create or replace function public.recurrence_create(p_task_id uuid, p_rule jsonb, p_template jsonb, p_expected_version bigint, p_operation_id uuid)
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
  perform private.refuse_past(v_old, v_task);
  perform private.fill_series(r.id);

  insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day, operation_id)
  values (v_id, v_uid, case when p_task_id is null then 'created' else 'rescheduled' end,
    case when p_task_id is not null then private.schedule_of(v_old) end, private.schedule_of(v_task), private.user_local_day(v_uid), p_operation_id);
  perform private.idempotency_store(v_uid, p_operation_id, 'recurrence_create', v_payload, v_id);
  return v_task;
end;
$$;

create or replace function public.recurrence_change_future(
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
  -- An occurrence that was moved on its own may go back to its own day in the series.
  if v_first <> v_old.occurrence_key then perform private.refuse_past(v_old, v_task); end if;
  perform private.fill_series(r.id);

  insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day, operation_id)
  values (p_task_id, v_uid,
    case when private.schedule_of(v_old) is distinct from private.schedule_of(v_task) then 'rescheduled' else 'updated' end,
    private.schedule_of(v_old), private.schedule_of(v_task), private.user_local_day(v_uid), p_operation_id);
  perform private.idempotency_store(v_uid, p_operation_id, 'recurrence_change_future', v_payload, p_task_id);
  return v_task;
end;
$$;
