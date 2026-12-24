-- System administrator (PRD FR18): manages accounts, never reads content.
-- There is no RLS policy for admins, so tasks, categories and preferences of others stay invisible to them.

create function private.require_admin() returns uuid
language plpgsql stable set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (
    select 1 from auth.users where id = v_uid and role = 'admin' and blocked_at is null
  ) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

create function public.admin_list_users()
returns table (id uuid, email text, display_name text, role text, blocked boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return query
    select u.id, u.email, p.display_name, u.role, u.blocked_at is not null, u.created_at
    from auth.users u left join public.profiles p on p.id = u.id
    order by u.role, u.created_at, u.email;
end;
$$;

-- The new user confirms the terms and 18+ personally at first sign-in.
create function public.admin_create_user(p_email text, p_password_hash text, p_name text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_admin();
  if coalesce(p_password_hash, '') = '' then
    raise exception 'password required' using errcode = 'MK400';
  end if;
  insert into auth.users (email, password_hash, raw_user_meta_data)
  values (lower(btrim(p_email)), p_password_hash, jsonb_build_object('full_name', p_name))
  returning auth.users.id into v_id;
  return v_id;
end;
$$;

-- Blocking also signs the user out everywhere.
create function public.admin_set_blocked(p_id uuid, p_blocked boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := private.require_admin();
begin
  if p_id = v_admin then
    raise exception 'cannot block yourself' using errcode = 'MK422';
  end if;
  update auth.users set blocked_at = case when p_blocked then coalesce(blocked_at, now()) end where id = p_id;
  if not found then raise exception 'user not found' using errcode = 'MK404'; end if;
  if p_blocked then delete from private.sessions where user_id = p_id; end if;
end;
$$;

create function public.admin_reset_password(p_id uuid, p_password_hash text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if coalesce(p_password_hash, '') = '' then
    raise exception 'password required' using errcode = 'MK400';
  end if;
  update auth.users set password_hash = p_password_hash where id = p_id;
  if not found then raise exception 'user not found' using errcode = 'MK404'; end if;
  delete from private.sessions where user_id = p_id;
end;
$$;

revoke all on function private.require_admin() from public;
revoke all on function public.admin_list_users() from public;
revoke all on function public.admin_create_user(text, text, text) from public;
revoke all on function public.admin_set_blocked(uuid, boolean) from public;
revoke all on function public.admin_reset_password(uuid, text) from public;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_create_user(text, text, text) to authenticated;
grant execute on function public.admin_set_blocked(uuid, boolean) to authenticated;
grant execute on function public.admin_reset_password(uuid, text) to authenticated;
