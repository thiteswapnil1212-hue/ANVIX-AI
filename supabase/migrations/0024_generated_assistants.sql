-- ANVIX AI — migration 0024: generated assistants
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (ADD COLUMN IF NOT EXISTS, CREATE
-- TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, DROP POLICY IF
-- EXISTS + CREATE POLICY).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code that reads the new column last. The code
-- tolerates the column/table being absent (fetchAssistants retries
-- without the origin column; the inference route stores zero
-- proposals when an insert fails), so a deploy before the live apply
-- cannot break chat. Until the live apply, no generated assistant
-- lands and no dismissal is recorded — expected, not a bug: labels
-- still infer and store exactly as before.
--
-- WHY IT EXISTS (generated assistants, 2026-12-05)
--   Personalisation infers interest labels per user, but the
--   assistant catalogue is the same fixed list for everyone — the
--   picker can only reorder it. Generated assistants close that gap:
--   the same once-a-day inference call also proposes up to 3
--   assistants from the user's own chats, stored as ordinary
--   `assistants` rows so the existing edit/delete flows just work.
--   The origin marker is what lets the picker show them in a
--   "For you" section above the general catalogue, and the dismissed
--   table is what stops a deleted assistant from being re-proposed
--   the next day.
--
-- WHAT IT ADDS
--   1. assistants.origin text — 'user' (default; every existing row
--      and every hand-made or copied assistant) or 'generated'
--      (model-proposed from the user's own chats). App-enforced:
--      only those two values are ever written; no CHECK constraint,
--      so the migration stays idempotent with plain ADD COLUMN.
--   2. Index on (owner_id, origin) for the picker's "For you" split.
--   3. dismissed_generated_assistants — (user_id, name) rows for
--      generated assistants the user deleted or dismissed. Name is
--      the NORMALISED name (lowercase, single spaces), so a dismissed
--      "dsa coach" blocks a re-proposed "DSA Coach". Primary key
--      (user_id, name) makes the record itself the dedupe — the
--      client upserts on conflict. No foreign key to assistants: a
--      dismissal must survive the assistant's deletion (that is its
--      whole point); only the account cascade remains.
--
-- No RLS change on assistants: the column lives on the table that
-- already has the "own rows" policy. The new table gets its own
-- "own rows" policy. Never roll this migration back by dropping the
-- column or the table (data loss) — roll back the code only; the
-- column stays, unused, until a later deploy.

alter table public.assistants
  add column if not exists origin text not null default 'user';

create index if not exists idx_assistants_owner_origin
  on public.assistants (owner_id, origin);

create table if not exists public.dismissed_generated_assistants (
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  dismissed_at timestamptz not null default now(),
  primary key (user_id, name)
);

alter table public.dismissed_generated_assistants enable row level security;

drop policy if exists "dismissed_generated_assistants: own rows" on public.dismissed_generated_assistants;
create policy "dismissed_generated_assistants: own rows" on public.dismissed_generated_assistants
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists idx_dismissed_generated_assistants_user
  on public.dismissed_generated_assistants (user_id);
