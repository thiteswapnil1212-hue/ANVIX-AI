-- ANVIX AI — migration 0037: soft delete for conversations (reliability 2026-12-10)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (ADD COLUMN IF NOT EXISTS, CREATE INDEX
-- IF NOT EXISTS).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code last. The code tolerates the column
-- being absent (fetchConversationList retries without deleted_at and
-- treats every row as live; softDeleteCloudConversation falls back
-- to the hard delete until this lands), so a deploy before the live
-- apply cannot break chat or deletes. Until the live apply, deletes
-- hard-delete exactly as today — after it, they mark deleted_at and
-- the row (and its messages) survive for restore / the 30-day purge.
--
-- No RLS change: the column lives on conversations, which already
-- has the "own rows" policy (auth.uid() = user_id) covering UPDATE,
-- so the app's soft delete needs no new policy. Never roll this
-- migration back by dropping the column (it would un-delete every
-- trashed chat) — roll back the code only; the column stays, unused,
-- until a later deploy.
--
-- The 30-day permanent purge is NOT in this migration: deleting rows
-- with deleted_at older than 30 days needs a schedule (pg_cron daily
-- DELETE, or the app's own task runner), and that step is still owed.
-- Purge SQL for the future step:
--   delete from public.conversations
--    where deleted_at < now() - interval '30 days';

alter table public.conversations
  add column if not exists deleted_at timestamptz null default null;

create index if not exists idx_conversations_user_deleted
  on public.conversations (user_id, updated_at desc)
  where deleted_at is null;
