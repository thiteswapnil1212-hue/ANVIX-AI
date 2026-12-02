-- ANVIX AI — migration 0021: user prompt templates
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE TABLE IF NOT EXISTS, DROP POLICY
-- IF EXISTS before CREATE POLICY).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code that reads the new table last. The code
-- tolerates the table being absent (the client helper returns a typed
-- "not set up yet" result and the picker keeps showing the 18 static
-- templates), so a deploy before the live apply cannot break chat.
-- Until the live apply, "Save as template" shows "Templates aren't
-- set up yet" — expected, not a bug.
--
-- WHY IT EXISTS (Wave 2 filler, 2026-12-01)
--   The template library is 18 static, curated prompts. A user who
--   writes a good prompt of their own has no way to reuse it. This
--   table stores their own prompts as templates, mirroring the
--   `assistants` table's owner + RLS shape (0018).
--
-- WHAT IT ADDS
--   1. user_prompt_templates — one row per saved prompt: owner,
--      auto-derived title, prompt text, category (default 'study';
--      v1 shows mine in their own "My templates" section, so the
--      category value is inert for now), created_at.
--   2. RLS "own rows" — a user reads/writes only their own rows.
--   3. No update path in v1 (delete + re-save instead).

create table if not exists public.user_prompt_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  prompt text not null,
  category text not null default 'study' check (
    category in ('interview', 'resume', 'code', 'study', 'writing', 'build')
  ),
  created_at timestamptz not null default now()
);

create index if not exists idx_user_prompt_templates_owner_created
  on public.user_prompt_templates (owner_id, created_at desc);

alter table public.user_prompt_templates enable row level security;

drop policy if exists "user_prompt_templates: own rows"
  on public.user_prompt_templates;
create policy "user_prompt_templates: own rows"
  on public.user_prompt_templates
  for all using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);
