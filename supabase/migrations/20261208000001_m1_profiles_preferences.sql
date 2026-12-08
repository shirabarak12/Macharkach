-- M1: profiles, preferences, inspiration messages.
-- Sources: architecture.md §6, §7; PRD FR01, FR13.
-- Runs on an empty Supabase database. Every exposed table has RLS with separate policies.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_valid_timezone(tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from pg_catalog.pg_timezone_names where name = tz);
$$;

create or replace function public.touch_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.version := old.version + 1;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(btrim(display_name)) between 1 and 60),
  onboarding_done boolean not null default false,
  adult_confirmed_at timestamptz,
  terms_version text,
  terms_accepted_at timestamptz,
  privacy_version text,
  privacy_accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1
);

comment on table public.profiles is 'User profile. Owner-only access (architecture §7). Consent fields are written only by accept_terms().';

-- ---------------------------------------------------------------------------
-- preferences
-- ---------------------------------------------------------------------------
create table public.preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  timezone text not null default 'Asia/Jerusalem',
  ai_enabled boolean not null default true,
  proactive_enabled boolean not null default true,
  challenge text check (challenge is null or challenge in ('overload', 'procrastination', 'time_management', 'other')),
  life_areas text[] not null default '{}'
    check (cardinality(life_areas) <= 12),
  notification_settings jsonb not null default '{}'::jsonb,
  quiet_hours jsonb,
  theme text not null default 'light' check (theme in ('light', 'dark', 'system')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 1,
  constraint preferences_timezone_iana check (public.is_valid_timezone(timezone))
);

comment on column public.preferences.life_areas is 'Onboarding "what matters to you" (S02). Used by M2 to suggest categories.';

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_row();
create trigger preferences_touch before update on public.preferences
  for each row execute function public.touch_row();

-- ---------------------------------------------------------------------------
-- New user bootstrap: one profile + one preferences row per auth user.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), '');
  v_tz text := new.raw_user_meta_data ->> 'timezone';
  v_terms text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'terms_version', '')), '');
  v_privacy text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'privacy_version', '')), '');
  v_consent boolean := v_terms is not null and v_privacy is not null
                       and coalesce((new.raw_user_meta_data ->> 'adult_confirmed')::boolean, false);
begin
  -- Email sign-up sends the consent given on S01 as metadata; the time is the server's sign-up time.
  -- Google sign-up has no such metadata and records consent later through accept_terms().
  insert into public.profiles (
    id, display_name, adult_confirmed_at, terms_version, terms_accepted_at, privacy_version, privacy_accepted_at
  )
  values (
    new.id,
    left(v_name, 60),
    case when v_consent then now() end,
    case when v_consent then left(v_terms, 32) end,
    case when v_consent then now() end,
    case when v_consent then left(v_privacy, 32) end,
    case when v_consent then now() end
  );

  insert into public.preferences (user_id, timezone)
  values (
    new.id,
    case when v_tz is not null and public.is_valid_timezone(v_tz) then v_tz else 'Asia/Jerusalem' end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Consent: recorded with server time, never from client-supplied timestamps.
-- ---------------------------------------------------------------------------
create or replace function public.accept_terms(p_terms_version text, p_privacy_version text, p_adult boolean)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.profiles;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_adult is not true then
    raise exception 'adult confirmation required' using errcode = '22023';
  end if;
  if coalesce(btrim(p_terms_version), '') = '' or coalesce(btrim(p_privacy_version), '') = '' then
    raise exception 'versions required' using errcode = '22023';
  end if;

  update public.profiles
     set adult_confirmed_at = coalesce(adult_confirmed_at, now()),
         terms_version = left(p_terms_version, 32),
         terms_accepted_at = now(),
         privacy_version = left(p_privacy_version, 32),
         privacy_accepted_at = now()
   where id = v_uid
  returning * into v_row;

  if v_row.id is null then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

revoke all on function public.accept_terms(text, text, boolean) from public, anon;
grant execute on function public.accept_terms(text, text, boolean) to authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- inspiration_messages: pre-approved pool (FR13). Read-only for signed-in users.
-- ---------------------------------------------------------------------------
create table public.inspiration_messages (
  id uuid primary key default gen_random_uuid(),
  text text not null check (char_length(btrim(text)) between 1 and 200),
  sort_order integer not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Privileges: column-level, so ownership and consent fields cannot be changed directly.
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.preferences, public.inspiration_messages from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (display_name, onboarding_done) on public.profiles to authenticated;

grant select on public.preferences to authenticated;
grant update (timezone, ai_enabled, proactive_enabled, challenge, life_areas, notification_settings, quiet_hours, theme)
  on public.preferences to authenticated;

grant select on public.inspiration_messages to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.preferences enable row level security;
alter table public.inspiration_messages enable row level security;

create policy profiles_select_own on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy profiles_update_own on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
-- No INSERT/DELETE policies: rows are created by handle_new_user and removed with the auth user.

create policy preferences_select_own on public.preferences
  for select to authenticated using ((select auth.uid()) = user_id);
create policy preferences_update_own on public.preferences
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy inspiration_select_active on public.inspiration_messages
  for select to authenticated using (active);
