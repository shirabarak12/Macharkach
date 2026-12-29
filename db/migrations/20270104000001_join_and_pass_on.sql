-- When someone leaves a group, their open tasks pass at once to the next member in line (asked for by שירה on 29.12.2026).
-- The line is the order of joining; after the last one comes the first.
alter table public.updates
  add column moved integer not null default 0,
  add column moved_to uuid references auth.users (id) on delete set null;

create or replace function public.group_leave(p_group uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.lock_group(p_group);
  v_next uuid;
  v_open uuid[];
  s public.shared_tasks;
begin
  select m.user_id into v_next
  from public.group_members m, public.group_members mine
  where m.group_id = p_group and mine.group_id = p_group and mine.user_id = v_uid and m.user_id <> v_uid
  order by (m.joined_at, m.user_id) < (mine.joined_at, mine.user_id), m.joined_at, m.user_id limit 1;
  v_open := array(
    select id from public.shared_tasks
    where group_id = p_group and assignee_id = v_uid and completed_at is null and deleted_at is null order by created_at, id for update);

  update public.shared_tasks set assignee_id = null, assignment = null where group_id = p_group and assignee_id = v_uid;
  delete from public.tasks t using public.shared_tasks x where t.shared_task_id = x.id and x.group_id = p_group and t.owner_id = v_uid;
  delete from public.updates u using public.shared_tasks x where u.shared_task_id = x.id and x.group_id = p_group and u.user_id = v_uid;
  delete from public.updates where group_id = p_group and user_id = v_uid;
  -- A link they made earlier must not lead them back in.
  delete from public.group_invites where group_id = p_group and created_by = v_uid and used_at is null;
  delete from public.group_members where group_id = p_group and user_id = v_uid;
  -- Nobody can reach a group without members, so it closes.
  if v_next is null then
    delete from public.groups where id = p_group;
  else
    for s in
      update public.shared_tasks set assignee_id = v_next, assignment = 'accepted', assigned_by = null where id = any(v_open) returning *
    loop
      perform private.give_copy(s); -- a new copy: the planning and the steps of the one who left stay private
    end loop;
    insert into public.updates (user_id, kind, group_id, actor_id, actor_name, moved, moved_to)
    select m.user_id, 'left', p_group, v_uid, (select display_name from public.profiles where id = v_uid), cardinality(v_open), v_next
    from public.group_members m where m.group_id = p_group;
  end if;
  perform private.tell(p_group, v_uid);
end;
$$;

-- The others are told when someone joins (asked for by שירה on 29.12.2026).
alter table public.updates
  drop constraint updates_kind_check,
  drop constraint updates_about,
  add constraint updates_kind_check check (kind in ('assigned', 'declined', 'completed', 'left', 'joined')),
  add constraint updates_about check ((kind in ('left', 'joined')) = (shared_task_id is null) and (shared_task_id is null) = (group_id is not null));

create or replace function public.invite_accept(p_token_hash text)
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
  insert into public.updates (user_id, kind, group_id, actor_id, actor_name)
  select m.user_id, 'joined', v.group_id, v_uid, (select display_name from public.profiles where id = v_uid)
  from public.group_members m where m.group_id = v.group_id;
  insert into public.group_members (group_id, user_id) values (v.group_id, v_uid);
  update public.group_invites set used_at = now() where id = v.id;
  perform private.tell(v.group_id);
  return v.group_id;
end;
$$;
