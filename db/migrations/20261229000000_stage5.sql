-- Stage 5: notes, brain dumps and the monthly AI cap.
-- Sources: PRD FR06, FR07; architecture.md 6, 10. Suggestions change nothing until the user approves them.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1
);
create index notes_user on public.notes (user_id, created_at desc, id desc);
create trigger notes_touch before update on public.notes
  for each row execute function public.touch_row();

-- One row per text that got suggestions. A text that failed stays only in the browser.
create table public.brain_dumps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  answers jsonb not null default '[]' check (jsonb_typeof(answers) = 'array'),
  suggestions jsonb not null check (jsonb_typeof(suggestions) = 'object'),
  saved integer[] not null default '{}',  -- positions of the suggestions that were approved
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1
);
create index brain_dumps_user on public.brain_dumps (user_id, created_at desc, id desc);
create trigger brain_dumps_touch before update on public.brain_dumps
  for each row execute function public.touch_row();

-- What each AI call cost. No user text. The row stays when the account is deleted, so the monthly sum stays true.
create table private.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  model text not null,
  input_tokens integer,
  output_tokens integer,
  cost_usd numeric(12, 6) not null check (cost_usd >= 0),
  state text not null default 'reserved' check (state in ('reserved', 'done', 'failed')),
  created_at timestamptz not null default now()
);
create index ai_usage_created on private.ai_usage (created_at);

-- ---------------------------------------------------------------------------
-- The cap: the highest possible cost is held before the call and replaced by the real cost after it.
-- Called by the server itself, never as a user.
-- ---------------------------------------------------------------------------
create function private.ai_month_cost()
returns numeric
language sql stable set search_path = '' as $$
  select coalesce(sum(cost_usd), 0) from private.ai_usage
  where created_at >= date_trunc('month', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem'
$$;

create function private.ai_reserve(p_user uuid, p_model text, p_cost numeric, p_budget numeric)
returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('ai_reserve')); -- two calls at once must not pass the cap together
  if private.ai_month_cost() + p_cost > p_budget then return null; end if;
  insert into private.ai_usage (user_id, model, cost_usd) values (p_user, p_model, p_cost) returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Notes
-- ---------------------------------------------------------------------------
create function private.lock_own_note(p_id uuid, p_user uuid, p_expected bigint)
returns public.notes
language plpgsql set search_path = '' as $$
declare v public.notes;
begin
  -- Another user's note looks exactly like a missing one.
  select * into v from public.notes where id = p_id and user_id = p_user and deleted_at is null for update;
  if not found then raise exception 'note not found' using errcode = 'MK404'; end if;
  if p_expected is null then raise exception 'expected version required' using errcode = 'MK400'; end if;
  if v.version <> p_expected then raise exception 'note changed elsewhere' using errcode = 'MK409'; end if;
  return v;
end;
$$;

create function public.note_save(p_id uuid, p_body text, p_expected_version bigint, p_operation_id uuid)
returns public.notes
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('id', p_id, 'body', p_body, 'v', p_expected_version);
  v_done uuid;
  v public.notes;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'note_save', v_payload);
  if v_done is not null then
    select * into v from public.notes where id = v_done and user_id = v_uid;
    return v;
  end if;
  if p_id is null then
    insert into public.notes (user_id, body) values (v_uid, btrim(p_body)) returning * into v;
  else
    perform private.lock_own_note(p_id, v_uid, p_expected_version);
    update public.notes set body = btrim(p_body) where id = p_id returning * into v;
  end if;
  perform private.idempotency_store(v_uid, p_operation_id, 'note_save', v_payload, v.id);
  return v;
end;
$$;

create function public.note_delete(p_id uuid, p_expected_version bigint)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  perform private.lock_own_note(p_id, auth.uid(), p_expected_version);
  update public.notes set deleted_at = now() where id = p_id;
end;
$$;

-- Restoring twice is fine.
create function public.note_restore(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  update public.notes set deleted_at = null
  where id = p_id and user_id = auth.uid() and (deleted_at is null or deleted_at >= now() - interval '30 days');
  if not found then raise exception 'note not found' using errcode = 'MK404'; end if;
end;
$$;

-- The task is created and the note moves to the bin together, or neither happens.
create function public.note_to_task(p_id uuid, p_fields jsonb, p_expected_version bigint, p_operation_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('id', p_id, 'fields', p_fields, 'v', p_expected_version);
  v_task uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_task := private.idempotency_check(v_uid, p_operation_id, 'note_to_task', v_payload);
  if v_task is not null then return v_task; end if;
  perform private.lock_own_note(p_id, v_uid, p_expected_version);
  select id into v_task from public.task_save(null, p_fields, null, gen_random_uuid());
  update public.notes set deleted_at = now() where id = p_id;
  perform private.idempotency_store(v_uid, p_operation_id, 'note_to_task', v_payload, v_task);
  return v_task;
end;
$$;

-- ---------------------------------------------------------------------------
-- Brain dumps
-- ---------------------------------------------------------------------------
-- p_replaces: the same text sent again with answers. It is replaced unless something from it was approved.
create function public.brain_dump_store(p_body text, p_answers jsonb, p_suggestions jsonb, p_replaces uuid)
returns public.brain_dumps
language plpgsql security definer set search_path = '' as $$
declare v public.brain_dumps;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  delete from public.brain_dumps where id = p_replaces and user_id = auth.uid() and saved = '{}';
  insert into public.brain_dumps (user_id, body, answers, suggestions)
  values (auth.uid(), p_body, p_answers, p_suggestions) returning * into v;
  return v;
end;
$$;

-- p_items: [{"index": 0, "task": {fields}} or {"index": 1, "note": "text"}]. Only these are saved, all or nothing.
create function public.brain_dump_approve(p_id uuid, p_items jsonb, p_operation_id uuid)
returns public.brain_dumps
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('id', p_id, 'items', p_items);
  v public.brain_dumps;
  x jsonb;
  v_index integer;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v from public.brain_dumps where id = p_id and user_id = v_uid for update;
  if not found then raise exception 'dump not found' using errcode = 'MK404'; end if;
  if private.idempotency_check(v_uid, p_operation_id, 'brain_dump_approve', v_payload) is not null then return v; end if;
  for x in select value from jsonb_array_elements(p_items) loop
    v_index := (x ->> 'index')::integer;
    if v_index is null or v_index < 0 or v_index >= jsonb_array_length(v.suggestions -> 'items') then
      raise exception 'no such suggestion' using errcode = 'MK400';
    end if;
    if v_index = any (v.saved) then raise exception 'already approved' using errcode = 'MK409'; end if;
    if x ? 'task' then
      perform public.task_save(null, x -> 'task', null, gen_random_uuid());
    else
      insert into public.notes (user_id, body) values (v_uid, btrim(x ->> 'note'));
    end if;
    v.saved := v.saved || v_index;
  end loop;
  update public.brain_dumps set saved = v.saved where id = p_id returning * into v;
  perform private.idempotency_store(v_uid, p_operation_id, 'brain_dump_approve', v_payload, p_id);
  return v;
end;
$$;

-- p_id null = the whole history. Tasks and notes that were approved are separate rows and stay.
create function public.brain_dump_delete(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  delete from public.brain_dumps where user_id = auth.uid() and (p_id is null or id = p_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
revoke all on public.notes, public.brain_dumps from anon, authenticated;
grant select on public.notes, public.brain_dumps to authenticated; -- writes only through the functions
alter table public.notes enable row level security;
alter table public.brain_dumps enable row level security;
create policy notes_select_own on public.notes for select to authenticated using ((select auth.uid()) = user_id);
create policy brain_dumps_select_own on public.brain_dumps for select to authenticated using ((select auth.uid()) = user_id);

revoke all on private.ai_usage from public, anon, authenticated;
revoke all on function private.ai_month_cost() from public, anon, authenticated;
revoke all on function private.ai_reserve(uuid, text, numeric, numeric) from public, anon, authenticated;
revoke all on function private.lock_own_note(uuid, uuid, bigint) from public, anon, authenticated;
revoke all on function public.note_save(uuid, text, bigint, uuid) from public, anon;
revoke all on function public.note_delete(uuid, bigint) from public, anon;
revoke all on function public.note_restore(uuid) from public, anon;
revoke all on function public.note_to_task(uuid, jsonb, bigint, uuid) from public, anon;
revoke all on function public.brain_dump_store(text, jsonb, jsonb, uuid) from public, anon;
revoke all on function public.brain_dump_approve(uuid, jsonb, uuid) from public, anon;
revoke all on function public.brain_dump_delete(uuid) from public, anon;
grant execute on function public.note_save(uuid, text, bigint, uuid) to authenticated;
grant execute on function public.note_delete(uuid, bigint) to authenticated;
grant execute on function public.note_restore(uuid) to authenticated;
grant execute on function public.note_to_task(uuid, jsonb, bigint, uuid) to authenticated;
grant execute on function public.brain_dump_store(text, jsonb, jsonb, uuid) to authenticated;
grant execute on function public.brain_dump_approve(uuid, jsonb, uuid) to authenticated;
grant execute on function public.brain_dump_delete(uuid) to authenticated;
