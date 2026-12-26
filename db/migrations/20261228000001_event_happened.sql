-- An event can be marked as one that took place. The mark is a field of event_save: true, false, or missing = as it was.
alter table public.calendar_events add column completed_at timestamptz;

create or replace function public.event_save(p_id uuid, p_fields jsonb, p_expected_version bigint, p_operation_id uuid)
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
  v_new.completed_at := case
    when p_fields ->> 'happened' is null then v_old.completed_at
    when (p_fields ->> 'happened')::boolean then coalesce(v_old.completed_at, now())
  end;
  -- A new day starts from today, as for tasks. A day that passed since may stay.
  v_tz := private.user_timezone(v_uid);
  v_day := coalesce(v_new.start_date, (v_new.starts_at at time zone v_tz)::date);
  if v_day < private.user_local_day(v_uid)
    and v_day is distinct from coalesce(v_old.start_date, (v_old.starts_at at time zone v_tz)::date)
  then
    raise exception 'the date is in the past' using errcode = 'MK426';
  end if;

  if p_id is null then
    insert into public.calendar_events (user_id, title, description, category_id, start_date, end_date, starts_at, ends_at, timezone, completed_at)
    values (v_uid, v_new.title, v_new.description, v_new.category_id, v_new.start_date, v_new.end_date, v_new.starts_at, v_new.ends_at, v_new.timezone, v_new.completed_at)
    returning * into v_new;
  else
    update public.calendar_events set
      title = v_new.title, description = v_new.description, category_id = v_new.category_id,
      start_date = v_new.start_date, end_date = v_new.end_date, starts_at = v_new.starts_at, ends_at = v_new.ends_at, timezone = v_new.timezone,
      completed_at = v_new.completed_at
    where id = p_id returning * into v_new;
  end if;
  perform private.idempotency_store(v_uid, p_operation_id, 'event_save', v_payload, v_new.id);
  return v_new;
end;
$$;
