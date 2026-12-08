-- Minimal stand-in for the parts of Supabase that migrations rely on, so RLS tests
-- can run on a plain PostgreSQL (CI service container) without a Supabase project.
-- It is applied ONLY when the database has no auth schema (i.e. never on real Supabase).
-- auth.uid() reads the JWT "sub" claim exactly like Supabase does, so tests exercise
-- real RLS as different signed-in users, not as a service role.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;

create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid;
$$;

grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
