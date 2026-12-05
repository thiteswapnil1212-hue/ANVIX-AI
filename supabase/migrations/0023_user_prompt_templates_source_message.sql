-- ANVIX AI — migration 0023: user prompt templates source message
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (ADD COLUMN IF NOT EXISTS, CREATE
-- INDEX IF NOT EXISTS).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code that reads the new column last. The code
-- tolerates the column being absent (fetchUserTemplates retries
-- without it and saveUserTemplate retries without it on a
-- missing-column error), so a deploy before the live apply cannot
-- break chat.
-- Until the live apply, "Saved ✓" markers are session-only again —
-- expected, not a bug: the template itself still saves and still
-- shows in the picker.
--
-- WHY IT EXISTS (Q2 fix, 2026-12-05; Q0 §3b)
--   "Save as template" reverted to "Save as template" after reload:
--   savedTemplateMessageIds is session-only state, never seeded from
--   the fetched templates, and the row carried no link back to the
--   message it came from. This column is that link, so the marker
--   survives reload — and deleting a template clears its marker.
--
-- WHAT IT ADDS
--   1. user_prompt_templates.source_message_id uuid — the id of the
--      chat message the template was saved from, nullable (older
--      rows have none). No FK: messages live in the messages table
--      keyed by conversation, and deleting a message must not
--      delete the template.
--   2. Index on (owner_id, source_message_id) for the seed lookup.
--
-- No RLS change: the column lives on user_prompt_templates, which
-- already has the "own rows" policy. Never roll this migration back
-- by dropping the column (data loss) — roll back the code only; the
-- column stays, unused, until a later deploy.

alter table public.user_prompt_templates
  add column if not exists source_message_id uuid;

create index if not exists idx_user_prompt_templates_owner_source
  on public.user_prompt_templates (owner_id, source_message_id);
