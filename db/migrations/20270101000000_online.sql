-- The system can also run on the internet: several servers, and a database whose owner is not a superuser.

-- Attempts to sign in and calls to the AI. The key is hashed, so no address is kept here.
create table private.attempts (
  key text primary key,
  count integer not null,
  reset_at timestamptz not null
);
create index attempts_reset on private.attempts (reset_at);
alter table private.attempts enable row level security;
revoke all on private.attempts from public, anon, authenticated;

create function private.attempt(p_key text, p_max integer, p_seconds integer)
returns boolean
language sql set search_path = '' as $$
  insert into private.attempts as a (key, count, reset_at)
  values (p_key, 1, now() + make_interval(secs => p_seconds))
  on conflict (key) do update set
    count = case when a.reset_at <= now() then 1 else a.count + 1 end,
    reset_at = case when a.reset_at <= now() then excluded.reset_at else a.reset_at end
  returning count <= p_max;
$$;
revoke all on function private.attempt(text, integer, integer) from public, anon, authenticated;

-- PostgreSQL 16: an owner who is not a superuser may switch to a role only after getting it explicitly.
do $$ begin
  if not pg_has_role(current_user, 'authenticated', 'SET') then grant authenticated to current_user; end if;
end $$;
