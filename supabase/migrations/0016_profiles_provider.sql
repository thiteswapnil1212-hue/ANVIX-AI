-- ANVIX AI — profiles: store the sign-in provider (auth wall, 2026-11-30)
--
-- Run once in the Supabase project: Dashboard -> SQL Editor -> New query.
-- Idempotent: safe to run twice. USER STEP — applying SQL is not done
-- by the build; see the Phase 0 checklist.
--
-- Why: every signed-up user must get a STORED profile row (email,
-- display name, auth provider, created_at). The profiles table from
-- supabase/schema.sql (applied 2026-11-22) already stores email,
-- display_name and created_at, and the handle_new_user() trigger
-- already fills them at sign-up — but there is no provider column,
-- so the row cannot say how the account was created (email today,
-- Google later). This migration adds it.
--
-- What it does, in order:
--   1. Adds public.profiles.provider (text, nullable — rows created
--      before this migration have no value until the backfill).
--   2. Backfills existing rows from auth.users.raw_app_meta_data ->>
--      'provider' ('email' for email sign-ups, 'google' for Google
--      ones), defaulting to 'email' when the metadata says nothing.
--      (0 users as of 2026-11-24, so this is a no-op live — but it is
--      correct on any database, not just an empty one.)
--   3. Updates handle_new_user() so every NEW sign-up stamps the
--      provider at insert time. The on_auth_user_created trigger
--      itself already exists (schema.sql) and calls this function,
--      so no trigger change is needed.
--   4. No RLS change: the "profiles: own row" policy
--      (auth.uid() = id) from schema.sql already limits every row to
--      its own user, for both reads and writes.

alter table public.profiles
  add column if not exists provider text;

update public.profiles p
set provider = coalesce(u.raw_app_meta_data ->> 'provider', 'email')
from auth.users u
where u.id = p.id
  and p.provider is null;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, provider)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'display_name', new.raw_user_meta_data ->> 'full_name'),
    coalesce(new.raw_app_meta_data ->> 'provider', 'email')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
