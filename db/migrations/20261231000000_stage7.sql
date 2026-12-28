-- Stage 7: "מחרכך" (postponing one or several tasks, and taking it back) and copying a day.
-- Sources: PRD FR08, FR09. What counts as a postponement is decided in one place: private.is_postponement (stage 6).

-- p_items: see private.reschedule. All of them move, or none.
create function public.tasks_postpone(p_items jsonb, p_operation_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  x jsonb;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if private.idempotency_check(v_uid, p_operation_id, 'tasks_postpone', p_items) is not null then return; end if;
  for x in select value from jsonb_array_elements(p_items) loop
    perform private.reschedule(v_uid, x, p_operation_id);
  end loop;
  perform private.idempotency_store(v_uid, p_operation_id, 'tasks_postpone', p_items, p_operation_id);
end;
$$;

-- Puts every task of one operation back where it was, and takes it out of the count. Refused if one of them moved again since.
create function public.tasks_postpone_undo(p_operation_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  h public.task_history;
  v public.tasks;
  v_any boolean := false;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  for h in
    select * from public.task_history
    where actor_id = v_uid and operation_id = p_operation_id and event_type = 'rescheduled' and reversed_at is null
    for update
  loop
    v_any := true;
    v := private.lock_own_task(h.task_id, v_uid, null, false);
    if private.schedule_of(v) is distinct from h.new_schedule then
      raise exception 'task changed elsewhere' using errcode = 'MK409';
    end if;
    update public.tasks set
      scheduled_date = (h.old_schedule ->> 'scheduled_date')::date,
      scheduled_start = (h.old_schedule ->> 'scheduled_start')::timestamptz,
      scheduled_end = (h.old_schedule ->> 'scheduled_end')::timestamptz
    where id = v.id;
    update public.task_history set reversed_at = now() where id = h.id;
  end loop;
  if not v_any then raise exception 'nothing to undo' using errcode = 'MK409'; end if;
end;
$$;

create function public.postponed_today()
returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.task_history
  where actor_id = auth.uid() and local_day = private.user_local_day(auth.uid()) and postponed and reversed_at is null;
$$;

-- Copies are new tasks in every way: task_save gives them the starting status and no history. All of them, or none.
create function public.tasks_copy(p_items jsonb, p_operation_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  for x in select value, ordinality as n from jsonb_array_elements(p_items) with ordinality loop
    -- The same request again gives the same ids, so nothing is copied twice.
    perform public.task_save(null, x.value, null, md5(p_operation_id::text || x.n)::uuid);
  end loop;
end;
$$;

revoke all on function public.tasks_postpone(jsonb, uuid) from public, anon;
revoke all on function public.tasks_postpone_undo(uuid) from public, anon;
revoke all on function public.postponed_today() from public, anon;
revoke all on function public.tasks_copy(jsonb, uuid) from public, anon;
grant execute on function public.tasks_postpone(jsonb, uuid) to authenticated;
grant execute on function public.tasks_postpone_undo(uuid) to authenticated;
grant execute on function public.postponed_today() to authenticated;
grant execute on function public.tasks_copy(jsonb, uuid) to authenticated;
