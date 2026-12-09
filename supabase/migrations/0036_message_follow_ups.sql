-- ANVIX AI — migration 0036: per-message follow-up chips (I3)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (ADD COLUMN IF NOT EXISTS).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code that reads the new column last. The code
-- tolerates the column being absent (mapMessageRow treats it as
-- absent; toMessageInsertRow omits it when undefined;
-- fetchConversationMessages retries with the legacy column list;
-- replaceMessages retries with the legacy six-column insert), so a
-- deploy before the live apply cannot break chat. Until the live
-- apply, follow-ups work in-session and are dropped on sync — after
-- it, they survive reload with no code change. (Same tolerance
-- pattern as migration 0020, pins.)
--
-- No RLS change: the column lives on messages, which already has
-- the "own rows" policies (auth.uid() = user_id). Never roll this
-- migration back by dropping the column (data loss) — roll back the
-- code only; the column stays, unused, until a later deploy.

alter table public.messages
  add column if not exists follow_ups jsonb default '[]'::jsonb;
