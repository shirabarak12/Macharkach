-- Stage 10: Google Calendar, only for reading, and signing in with Google.
-- Only the server writes here. A user can read their own rows and cannot change them.

alter table auth.users add column google_sub text unique;
comment on column auth.users.google_sub is 'The Google account that may sign in to this account. Connected only from inside the account.';

create table public.google_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  id uuid not null unique default gen_random_uuid(), -- a new one for every connection, so a late answer never lands in the next one
  email text not null,
  state text not null default 'active' check (state in ('active', 'expired')),
  failed boolean not null default false, -- the last attempt to read failed
  tried_at timestamptz,
  synced_at timestamptz,
  created_at timestamptz not null default now()
);

-- Encrypted by the server; the key is never in the database.
create table private.google_tokens (
  connection_id uuid primary key references public.google_connections (id) on delete cascade,
  refresh_token text not null
);

-- A copy of what Google returned the last time. It is apart from calendar_events, so nothing can edit it as an event.
create table public.google_events (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.google_connections (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  start_date date, -- whole days, both included
  end_date date,
  starts_at timestamptz,
  ends_at timestamptz,
  free boolean not null, -- marked in Google as time that is not taken
  constraint google_events_days_or_hours check (
    (start_date is not null and end_date >= start_date and starts_at is null and ends_at is null)
    or (start_date is null and end_date is null and starts_at is not null and ends_at >= starts_at))
);
create index google_events_hours on public.google_events (user_id, starts_at);
create index google_events_days on public.google_events (user_id, start_date);
create index google_events_connection on public.google_events (connection_id);

alter table public.google_connections enable row level security;
alter table public.google_events enable row level security;
alter table private.google_tokens enable row level security;
revoke all on public.google_connections, public.google_events from public, anon, authenticated;
revoke all on private.google_tokens from public, anon, authenticated;
grant select on public.google_connections, public.google_events to authenticated;
create policy own_connection on public.google_connections for select to authenticated using (user_id = (select auth.uid()));
create policy own_events on public.google_events for select to authenticated using (user_id = (select auth.uid()));
