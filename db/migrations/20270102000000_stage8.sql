-- Stage 8: groups, lists, shared tasks, invitations by link and updates inside the app.
-- Sources: PRD FR10, FR11; architecture.md 6, 7, 12.
-- Members only read these tables; every change goes through the functions below. All members are equal.
-- A shared task that its assignee accepted has a copy among the assignee's own tasks (tasks.shared_task_id).
-- When it is planned, its steps and its category belong to the copy and stay private.

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default clock_timestamp(),
  primary key (group_id, user_id)
);
create index group_members_user on public.group_members (user_id);

-- Only the hash of the link is stored. One use, seven days.
create table public.group_invites (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  token_hash text not null unique check (char_length(token_hash) = 64),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);
create index group_invites_group on public.group_invites (group_id);

create table public.group_lists (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 60),
  created_at timestamptz not null default clock_timestamp()
);
create index group_lists_group on public.group_lists (group_id);

create table public.shared_tasks (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  list_id uuid not null references public.group_lists (id) on delete cascade,
  title text not null check (title = btrim(title) and char_length(title) between 1 and 200),
  description text check (char_length(description) <= 5000),
  due_date date,
  assignee_id uuid references auth.users (id) on delete set null,
  assignment text check (assignment in ('pending', 'accepted')),
  assigned_by uuid references auth.users (id) on delete set null,
  completed_at timestamptz,
  completed_by uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1,
  constraint shared_tasks_assignment check (assignee_id is null or assignment is not null)
);
create index shared_tasks_group on public.shared_tasks (group_id, list_id);
create index shared_tasks_assignee on public.shared_tasks (assignee_id) where deleted_at is null;
create trigger shared_tasks_touch before update on public.shared_tasks
  for each row execute function public.touch_row();

create table public.updates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('assigned', 'declined', 'completed')),
  shared_task_id uuid not null references public.shared_tasks (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz
);
create index updates_user on public.updates (user_id, created_at desc);
create index updates_task on public.updates (shared_task_id);

alter table public.tasks
  add column shared_task_id uuid references public.shared_tasks (id) on delete cascade,
  add constraint tasks_shared_single check (shared_task_id is null or (recurrence_id is null and parent_id is null));
create unique index tasks_shared_owner on public.tasks (shared_task_id, owner_id) where shared_task_id is not null;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function private.is_member(p_group uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members where group_id = p_group and user_id = auth.uid());
$$;

-- Tells the server which group changed, and nothing else (architecture 12). p_user: someone who is no longer a member.
create function private.tell(p_group uuid, p_user uuid default null)
returns void
language sql set search_path = '' as $$
  select pg_notify('macharkach_live', p_group::text || ':' || coalesce(p_user::text, ''));
$$;

-- Locks the group for a change. To anyone who is not a member it looks like a missing one.
create function private.lock_group(p_group uuid)
returns uuid
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  perform 1 from public.groups where id = p_group for update;
  if not found or not private.is_member(p_group) then raise exception 'group not found' using errcode = 'MK404'; end if;
  return auth.uid();
end;
$$;

create function private.lock_shared(p_id uuid, p_version bigint, p_deleted boolean default false)
returns public.shared_tasks
language plpgsql set search_path = '' as $$
declare v public.shared_tasks;
begin
  perform private.lock_group((select group_id from public.shared_tasks where id = p_id));
  select * into v from public.shared_tasks where id = p_id for update;
  if not found or (v.deleted_at is not null) <> p_deleted then raise exception 'task not found' using errcode = 'MK404'; end if;
  if not p_deleted and v.version is distinct from p_version then raise exception 'task changed elsewhere' using errcode = 'MK409'; end if;
  return v;
end;
$$;

-- The accepted task joins the assignee's own tasks.
create function private.give_copy(s public.shared_tasks)
returns void
language plpgsql set search_path = '' as $$
declare v public.tasks;
begin
  delete from public.tasks where shared_task_id = s.id and owner_id = s.assignee_id;
  insert into public.tasks (owner_id, created_by, title, due_date, status, timezone, shared_task_id)
  values (s.assignee_id, s.assignee_id, s.title, s.due_date, 'not_started', private.user_timezone(s.assignee_id), s.id)
  returning * into v;
  insert into public.task_history (task_id, actor_id, event_type, new_schedule, local_day)
  values (v.id, v.owner_id, 'created', private.schedule_of(v), private.user_local_day(v.owner_id));
end;
$$;

create function private.finish_shared(s public.shared_tasks, p_actor uuid, p_done boolean)
returns void
language plpgsql set search_path = '' as $$
declare v_copy uuid;
begin
  update public.shared_tasks set
    completed_at = case when p_done then now() end,
    completed_by = case when p_done then p_actor end
  where id = s.id;
  -- The copy follows. When the change began there, it already has this status.
  update public.tasks set status = case when p_done then 'completed' else 'not_started' end, completed_at = case when p_done then now() end
  where shared_task_id = s.id and deleted_at is null and (status = 'completed') <> p_done and owner_id = s.assignee_id
  returning id into v_copy;
  if v_copy is not null and s.assignee_id = p_actor then
    insert into public.task_history (task_id, actor_id, event_type, local_day)
    values (v_copy, p_actor, case when p_done then 'completed' else 'reopened' end, private.user_local_day(p_actor));
  end if;
  delete from public.updates where shared_task_id = s.id and kind = 'completed';
  if p_done then
    insert into public.updates (user_id, kind, shared_task_id, actor_id)
    select user_id, 'completed', s.id, p_actor from public.group_members where group_id = s.group_id and user_id <> p_actor;
  elsif s.assignment = 'accepted' and not exists (
    select 1 from public.tasks where shared_task_id = s.id and owner_id = s.assignee_id and deleted_at is null
  ) then
    -- The assignee threw the finished task away; now that it is open again, nobody has it.
    update public.shared_tasks set assignee_id = null, assignment = null where id = s.id;
  end if;
  perform private.tell(s.group_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- The copy and the shared task stay the same, whichever way one of them changes
-- ---------------------------------------------------------------------------
-- The name and the last date belong to the group.
create function private.keep_shared_fields()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select title, due_date, null into new.title, new.due_date, new.due_at from public.shared_tasks where id = new.shared_task_id;
  return new;
end;
$$;
create trigger tasks_shared_fields before update on public.tasks
  for each row when (new.shared_task_id is not null) execute function private.keep_shared_fields();

create function private.follow_copy()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.shared_tasks;
begin
  select * into s from public.shared_tasks where id = new.shared_task_id for update;
  if old.deleted_at is null and new.deleted_at is not null then
    -- Thrown away by the assignee: an open task goes back to the group without an assignee.
    if s.deleted_at is null and s.completed_at is null and s.assignee_id = new.owner_id then
      update public.shared_tasks set assignee_id = null, assignment = null where id = s.id;
      perform private.tell(s.group_id);
    end if;
  elsif old.deleted_at is not null and new.deleted_at is null then
    if s.deleted_at is null and s.completed_at is null and s.assignee_id is null then
      update public.shared_tasks set assignee_id = new.owner_id, assignment = 'accepted', assigned_by = new.owner_id where id = s.id;
      perform private.tell(s.group_id);
    elsif s.deleted_at is not null or s.assignee_id is distinct from new.owner_id then
      raise exception 'the group changed this task' using errcode = 'MK409';
    end if;
  elsif s.deleted_at is null and (new.status = 'completed') <> (s.completed_at is not null) then
    perform private.finish_shared(s, new.owner_id, new.status = 'completed');
  end if;
  return null;
end;
$$;
create trigger tasks_follow_copy after update on public.tasks
  for each row when (new.shared_task_id is not null and (old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at))
  execute function private.follow_copy();

-- ---------------------------------------------------------------------------
-- Groups, members and invitations
-- ---------------------------------------------------------------------------
create function public.group_create(p_name text, p_operation_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_id := private.idempotency_check(v_uid, p_operation_id, 'group_create', to_jsonb(p_name));
  if v_id is not null then return v_id; end if;
  insert into public.groups (name) values (btrim(p_name)) returning id into v_id;
  insert into public.group_members (group_id, user_id) values (v_id, v_uid);
  insert into public.group_lists (group_id, name) values (v_id, 'משימות');
  perform private.idempotency_store(v_uid, p_operation_id, 'group_create', to_jsonb(p_name), v_id);
  perform private.tell(v_id);
  return v_id;
end;
$$;

create function public.group_rename(p_group uuid, p_name text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_group(p_group);
  update public.groups set name = btrim(p_name) where id = p_group;
  perform private.tell(p_group);
end;
$$;

-- Access ends at once. The tasks stay with the group, and those of the one who left have no assignee.
create function public.group_leave(p_group uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.lock_group(p_group);
begin
  update public.shared_tasks set assignee_id = null, assignment = null where group_id = p_group and assignee_id = v_uid;
  delete from public.tasks t using public.shared_tasks s where t.shared_task_id = s.id and s.group_id = p_group and t.owner_id = v_uid;
  delete from public.updates u using public.shared_tasks s where u.shared_task_id = s.id and s.group_id = p_group and u.user_id = v_uid;
  -- A link they made earlier must not lead them back in.
  delete from public.group_invites where group_id = p_group and created_by = v_uid and used_at is null;
  delete from public.group_members where group_id = p_group and user_id = v_uid;
  -- Nobody can reach a group without members, so it closes.
  if not exists (select 1 from public.group_members where group_id = p_group) then
    delete from public.groups where id = p_group;
  end if;
  perform private.tell(p_group, v_uid);
end;
$$;

-- The names of the people in the caller's groups; never their addresses.
create function public.group_people()
returns table (group_id uuid, user_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select m.group_id, m.user_id, p.display_name
  from public.group_members mine
  join public.group_members m on m.group_id = mine.group_id
  join public.profiles p on p.id = m.user_id
  where mine.user_id = auth.uid()
  order by m.joined_at, m.user_id;
$$;

create function public.invite_create(p_group uuid, p_token_hash text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.lock_group(p_group);
begin
  insert into public.group_invites (group_id, token_hash, created_by) values (p_group, p_token_hash, v_uid);
  perform private.tell(p_group);
end;
$$;

create function public.invite_cancel(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_group uuid := (select group_id from public.group_invites where id = p_id);
begin
  perform private.lock_group(v_group);
  delete from public.group_invites where id = p_id and used_at is null;
  perform private.tell(v_group);
end;
$$;

-- What the invited person sees before joining.
create function public.invite_look(p_token_hash text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select jsonb_build_object('group_id', g.id, 'name', g.name, 'member', private.is_member(g.id),
    'members', (select count(*) from public.group_members m where m.group_id = g.id)) into v
  from public.group_invites i join public.groups g on g.id = i.group_id
  where i.token_hash = p_token_hash and (private.is_member(g.id) or (i.used_at is null and i.expires_at > now()));
  if v is null then raise exception 'invitation not found' using errcode = 'MK404'; end if;
  return v;
end;
$$;

create function public.invite_accept(p_token_hash text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v public.group_invites;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  perform 1 from public.groups where id = (select group_id from public.group_invites where token_hash = p_token_hash) for update;
  select * into v from public.group_invites where token_hash = p_token_hash for update;
  if v.id is not null and private.is_member(v.group_id) then return v.group_id; end if;
  if v.id is null or v.used_at is not null or v.expires_at <= now() then
    raise exception 'invitation not found' using errcode = 'MK404';
  end if;
  insert into public.group_members (group_id, user_id) values (v.group_id, v_uid);
  update public.group_invites set used_at = now() where id = v.id;
  perform private.tell(v.group_id);
  return v.group_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Lists
-- ---------------------------------------------------------------------------
create function public.list_save(p_id uuid, p_group uuid, p_name text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_group(p_group);
  if p_id is null then
    insert into public.group_lists (group_id, name) values (p_group, btrim(p_name));
  else
    update public.group_lists set name = btrim(p_name) where id = p_id and group_id = p_group;
    if not found then raise exception 'list not found' using errcode = 'MK404'; end if;
  end if;
  perform private.tell(p_group);
end;
$$;

-- Only a list without tasks, so nobody's task disappears with it. One list always stays.
create function public.list_delete(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_group uuid := (select group_id from public.group_lists where id = p_id);
begin
  perform private.lock_group(v_group);
  if exists (select 1 from public.shared_tasks where list_id = p_id and deleted_at is null)
    or (select count(*) from public.group_lists where group_id = v_group) < 2 then
    raise exception 'the list is in use' using errcode = 'MK409';
  end if;
  -- Deleted tasks can still be restored, to the oldest list that is left.
  update public.shared_tasks set list_id = (
    select id from public.group_lists where group_id = v_group and id <> p_id order by created_at limit 1
  ) where list_id = p_id;
  delete from public.group_lists where id = p_id;
  perform private.tell(v_group);
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared tasks
-- ---------------------------------------------------------------------------
-- p_fields: {"list_id", "title", "description", "due_date"}
create function public.shared_save(p_id uuid, p_fields jsonb, p_version bigint, p_operation_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb := jsonb_build_object('id', p_id, 'fields', p_fields, 'v', p_version);
  v_done uuid;
  v_list public.group_lists;
  v_old public.shared_tasks;
  v_id uuid;
  v_due date := (p_fields ->> 'due_date')::date;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  v_done := private.idempotency_check(v_uid, p_operation_id, 'shared_save', v_payload);
  if v_done is not null then return v_done; end if;
  if p_id is not null then v_old := private.lock_shared(p_id, p_version); end if;
  select * into v_list from public.group_lists where id = (p_fields ->> 'list_id')::uuid;
  if v_old.id is null then
    perform private.lock_group(v_list.group_id);
  elsif v_list.group_id is distinct from v_old.group_id then
    raise exception 'list not found' using errcode = 'MK404';
  end if;
  if v_due < private.user_local_day(v_uid) and v_due is distinct from v_old.due_date then
    raise exception 'a new date cannot be in the past' using errcode = 'MK426';
  end if;
  if p_id is null then
    insert into public.shared_tasks (group_id, list_id, title, description, due_date, created_by)
    values (v_list.group_id, v_list.id, btrim(p_fields ->> 'title'), nullif(btrim(p_fields ->> 'description'), ''), v_due, v_uid)
    returning id into v_id;
  else
    v_id := p_id;
    update public.shared_tasks set
      list_id = v_list.id, title = btrim(p_fields ->> 'title'), description = nullif(btrim(p_fields ->> 'description'), ''), due_date = v_due
    where id = p_id;
    -- The trigger copies the name and the date.
    update public.tasks set title = title where shared_task_id = p_id;
  end if;
  perform private.idempotency_store(v_uid, p_operation_id, 'shared_save', v_payload, v_id);
  perform private.tell(v_list.group_id);
  return v_id;
end;
$$;

-- To myself: at once. To someone else: only after they accept. p_assignee null: nobody.
create function public.shared_assign(p_id uuid, p_assignee uuid, p_version bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.shared_tasks := private.lock_shared(p_id, p_version);
begin
  if s.completed_at is not null then raise exception 'task is completed' using errcode = 'MK409'; end if;
  if p_assignee is not null and not exists (select 1 from public.group_members where group_id = s.group_id and user_id = p_assignee) then
    raise exception 'member not found' using errcode = 'MK404';
  end if;
  if s.assignee_id is not distinct from p_assignee and not (p_assignee = v_uid and s.assignment = 'pending') then return; end if;
  update public.shared_tasks set
    assignee_id = p_assignee,
    assignment = case when p_assignee = v_uid then 'accepted' when p_assignee is not null then 'pending' end,
    assigned_by = case when p_assignee is not null then v_uid end
  where id = p_id returning * into s;
  delete from public.tasks where shared_task_id = p_id;
  delete from public.updates where shared_task_id = p_id and kind = 'assigned';
  if s.assignment = 'accepted' then
    perform private.give_copy(s);
  elsif s.assignment = 'pending' then
    insert into public.updates (user_id, kind, shared_task_id, actor_id) values (p_assignee, 'assigned', p_id, v_uid);
  end if;
  perform private.tell(s.group_id);
end;
$$;

-- Only the one who was asked can answer.
create function public.shared_answer(p_id uuid, p_accept boolean, p_version bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  s public.shared_tasks := private.lock_shared(p_id, p_version);
begin
  if s.assignee_id is distinct from v_uid or s.assignment <> 'pending' or s.completed_at is not null then
    raise exception 'nothing to answer' using errcode = 'MK409';
  end if;
  update public.updates set read_at = coalesce(read_at, now()) where shared_task_id = p_id and user_id = v_uid and kind = 'assigned';
  if p_accept then
    update public.shared_tasks set assignment = 'accepted' where id = p_id;
    perform private.give_copy(s);
  else
    update public.shared_tasks set assignee_id = null, assignment = null where id = p_id;
    insert into public.updates (user_id, kind, shared_task_id, actor_id)
    select user_id, 'declined', p_id, v_uid from public.group_members where group_id = s.group_id and user_id = s.assigned_by;
  end if;
  perform private.tell(s.group_id);
end;
$$;

create function public.shared_complete(p_id uuid, p_done boolean, p_version bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare s public.shared_tasks := private.lock_shared(p_id, p_version);
begin
  if (s.completed_at is not null) = p_done then return; end if;
  perform private.finish_shared(s, auth.uid(), p_done);
end;
$$;

create function public.shared_delete(p_id uuid, p_version bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare s public.shared_tasks := private.lock_shared(p_id, p_version);
begin
  update public.shared_tasks set deleted_at = now() where id = p_id;
  update public.tasks set deleted_at = now() where shared_task_id = p_id and deleted_at is null;
  perform private.tell(s.group_id);
end;
$$;

-- Any member, within 30 days. The assignee gets the same copy back, with their planning.
create function public.shared_restore(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare s public.shared_tasks := private.lock_shared(p_id, null, true);
begin
  if s.deleted_at < now() - interval '30 days' then raise exception 'task not found' using errcode = 'MK404'; end if;
  update public.shared_tasks set deleted_at = null where id = p_id returning * into s;
  update public.tasks set deleted_at = null where shared_task_id = p_id and owner_id = s.assignee_id;
  if not found and s.assignment = 'accepted' and s.completed_at is null then perform private.give_copy(s); end if;
  perform private.tell(s.group_id);
end;
$$;

create function public.updates_read()
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  update public.updates set read_at = now() where user_id = auth.uid() and read_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
do $$
declare t text; f regprocedure;
begin
  foreach t in array array['groups', 'group_members', 'group_invites', 'group_lists', 'shared_tasks', 'updates'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
  foreach f in array array[
    'public.group_create(text, uuid)', 'public.group_rename(uuid, text)', 'public.group_leave(uuid)', 'public.group_people()',
    'public.invite_create(uuid, text)', 'public.invite_cancel(uuid)', 'public.invite_look(text)', 'public.invite_accept(text)',
    'public.list_save(uuid, uuid, text)', 'public.list_delete(uuid)', 'public.shared_save(uuid, jsonb, bigint, uuid)',
    'public.shared_assign(uuid, uuid, bigint)', 'public.shared_answer(uuid, boolean, bigint)', 'public.shared_complete(uuid, boolean, bigint)',
    'public.shared_delete(uuid, bigint)', 'public.shared_restore(uuid)', 'public.updates_read()']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

grant select on public.groups, public.group_members, public.group_lists, public.shared_tasks, public.updates to authenticated;
grant select (id, group_id, created_by, created_at, expires_at, used_at) on public.group_invites to authenticated;

create policy groups_members on public.groups for select to authenticated using (private.is_member(id));
create policy group_members_members on public.group_members for select to authenticated using (private.is_member(group_id));
create policy group_invites_members on public.group_invites for select to authenticated using (private.is_member(group_id));
create policy group_lists_members on public.group_lists for select to authenticated using (private.is_member(group_id));
create policy shared_tasks_members on public.shared_tasks for select to authenticated using (private.is_member(group_id));
create policy updates_own on public.updates for select to authenticated using ((select auth.uid()) = user_id);
