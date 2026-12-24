-- Base: accounts, sessions and the roles that Row Level Security relies on.
-- Runs on an empty PostgreSQL. The server opens each request with SET LOCAL ROLE authenticated
-- and puts the signed-in user's id in request.jwt.claims; auth.uid() reads it (architecture §7).

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;

create schema auth;
create schema private;
revoke all on schema private from public;
grant usage on schema auth, public to anon, authenticated;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
  password_hash text,
  role text not null default 'user' check (role in ('user', 'admin')),
  blocked_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table auth.users is 'Accounts. No role except the owner can read it; the server and the admin functions do.';

create table private.sessions (
  token_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user on private.sessions (user_id);

create function auth.uid() returns uuid language sql stable set search_path = '' as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
$$;
grant execute on function auth.uid() to anon, authenticated;
