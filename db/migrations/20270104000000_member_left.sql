-- An update when someone leaves a group (PRD FR10, asked for by שירה on 29.12.2026).
-- It is about the group and not about a task. The name is kept, since people outside the group are not visible in it.
alter table public.updates
  alter column shared_task_id drop not null,
  add column group_id uuid references public.groups (id) on delete cascade,
  add column actor_name text,
  drop constraint updates_kind_check,
  add constraint updates_kind_check check (kind in ('assigned', 'declined', 'completed', 'left')),
  add constraint updates_about check ((kind = 'left') = (shared_task_id is null) and (kind = 'left') = (group_id is not null));
create index updates_group on public.updates (group_id) where group_id is not null;

create or replace function public.group_leave(p_group uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.lock_group(p_group);
begin
  update public.shared_tasks set assignee_id = null, assignment = null where group_id = p_group and assignee_id = v_uid;
  delete from public.tasks t using public.shared_tasks s where t.shared_task_id = s.id and s.group_id = p_group and t.owner_id = v_uid;
  delete from public.updates u using public.shared_tasks s where u.shared_task_id = s.id and s.group_id = p_group and u.user_id = v_uid;
  delete from public.updates where group_id = p_group and user_id = v_uid;
  -- A link they made earlier must not lead them back in.
  delete from public.group_invites where group_id = p_group and created_by = v_uid and used_at is null;
  delete from public.group_members where group_id = p_group and user_id = v_uid;
  insert into public.updates (user_id, kind, group_id, actor_id, actor_name)
  select m.user_id, 'left', p_group, v_uid, (select display_name from public.profiles where id = v_uid)
  from public.group_members m where m.group_id = p_group;
  -- Nobody can reach a group without members, so it closes.
  if not exists (select 1 from public.group_members where group_id = p_group) then
    delete from public.groups where id = p_group;
  end if;
  perform private.tell(p_group, v_uid);
end;
$$;
