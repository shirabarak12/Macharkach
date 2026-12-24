-- Stage 2: "when" without an hour, no importance, 12 category colours, form of address.
-- Sources: PRD FR01-FR04, FR15; design.md 2.3, 10; architecture.md 6.
-- Runs on an empty database and on one that already holds data.

-- ---------------------------------------------------------------------------
-- Form of address: null = not chosen, and the screens then use the plural.
-- ---------------------------------------------------------------------------
alter table public.preferences
  add column address_form text check (address_form is null or address_form in ('female', 'male', 'plural'));
grant update (address_form) on public.preferences to authenticated;

-- ---------------------------------------------------------------------------
-- Categories: a colour of its own for each of the 12 defaults (names as in design.md 2.3).
-- ---------------------------------------------------------------------------
alter table public.categories drop constraint categories_color_check;

-- Defaults that still have their original colour get their new one.
update public.categories c set color = d.color
from (values
  ('עבודה וקריירה', 'blue', 'work'),
  ('בית ומשק בית', 'butter', 'home'),
  ('לימודים והתפתחות מקצועית', 'lavender', 'study'),
  ('זוגיות', 'pink', 'couple'),
  ('משפחה וחברים', 'pink', 'family'),
  ('בריאות וכושר', 'pistachio', 'health'),
  ('כספים ותשלומים', 'butter', 'money'),
  ('קניות וסידורים', 'blue', 'errands'),
  ('פנאי ותחביבים', 'pistachio', 'leisure'),
  ('זמן לעצמי', 'lavender', 'self'),
  ('התפתחות אישית', 'pistachio', 'growth'),
  ('כללי', 'lavender', 'general')
) as d(name, old_color, color)
where c.name = d.name and c.color = d.old_color;

-- A colour the user picked becomes the closest new one.
update public.categories set color = case color
    when 'pistachio' then 'health'
    when 'lavender' then 'study'
    when 'butter' then 'home'
    when 'pink' then 'couple'
    when 'blue' then 'work' end
where color in ('pistachio', 'lavender', 'butter', 'pink', 'blue');

alter table public.categories
  alter column color set default 'general',
  add constraint categories_color_check check (color in (
    'work', 'home', 'study', 'couple', 'family', 'health', 'money', 'errands', 'leisure', 'self', 'growth', 'general'
  ));

create or replace function public.create_default_categories(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.categories (user_id, name, color, sort_order, is_default_general)
  select p_user, d.name, d.color, d.ord, d.name = 'כללי'
  from (values
    (1, 'עבודה וקריירה', 'work'),
    (2, 'בית ומשק בית', 'home'),
    (3, 'לימודים והתפתחות מקצועית', 'study'),
    (4, 'זוגיות', 'couple'),
    (5, 'משפחה וחברים', 'family'),
    (6, 'בריאות וכושר', 'health'),
    (7, 'כספים ותשלומים', 'money'),
    (8, 'קניות וסידורים', 'errands'),
    (9, 'פנאי ותחביבים', 'leisure'),
    (10, 'זמן לעצמי', 'self'),
    (11, 'התפתחות אישית', 'growth'),
    (12, 'כללי', 'general')
  ) as d(ord, name, color)
  on conflict do nothing;
$$;

-- ---------------------------------------------------------------------------
-- Tasks: importance is gone; "when" is a day (scheduled_date) or a day and hour (scheduled_start).
-- ---------------------------------------------------------------------------
alter table public.tasks
  drop column importance,
  add column scheduled_date date,
  add constraint tasks_one_schedule check (scheduled_date is null or scheduled_start is null);
create index tasks_owner_sched_date on public.tasks (owner_id, scheduled_date) where deleted_at is null;

create or replace function private.schedule_of(t public.tasks)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'due_date', t.due_date, 'due_at', t.due_at,
    'scheduled_date', t.scheduled_date, 'scheduled_start', t.scheduled_start, 'scheduled_end', t.scheduled_end
  );
$$;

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
      owner_id, created_by, title, description, category_id, status, urgency,
      due_date, due_at, scheduled_date, scheduled_start, scheduled_end, duration_minutes, timezone, completed_at
    ) values (
      v_uid, v_uid,
      btrim(coalesce(p_fields ->> 'title', '')),
      nullif(btrim(coalesce(p_fields ->> 'description', '')), ''),
      v_category, v_status,
      (p_fields ->> 'urgency')::smallint,
      (p_fields ->> 'due_date')::date, (p_fields ->> 'due_at')::timestamptz,
      (p_fields ->> 'scheduled_date')::date, (p_fields ->> 'scheduled_start')::timestamptz, (p_fields ->> 'scheduled_end')::timestamptz,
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
      due_date = (p_fields ->> 'due_date')::date,
      due_at = (p_fields ->> 'due_at')::timestamptz,
      scheduled_date = (p_fields ->> 'scheduled_date')::date,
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
-- Daily messages that spoke to one person now fit every form of address.
-- ---------------------------------------------------------------------------
update public.inspiration_messages m set text = d.new_text
from (values
  ('כל מה שהספקת היום נחשב.', 'כל מה שנעשה היום נחשב.'),
  ('זמן לעצמך הוא גם משימה חשובה.', 'זמן לעצמי הוא גם משימה חשובה.'),
  ('מה שעשית אתמול עדיין שווה משהו היום.', 'מה שנעשה אתמול עדיין שווה משהו היום.'),
  ('הבחירה תמיד בידיים שלך.', 'תמיד אפשר לבחור אחרת.')
) as d(old_text, new_text)
where m.text = d.old_text;
