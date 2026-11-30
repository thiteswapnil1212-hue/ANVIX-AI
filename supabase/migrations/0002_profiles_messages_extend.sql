-- ANVIX AI — migration 0002: extend profiles + messages
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after supabase/schema.sql (base). Idempotent — safe to re-run.
-- What it does:
--   profiles: global custom instructions (Memory v1), avatar, default chat
--     mode / thinking level.
--   messages: persist thinking text, grounding sources, attachments and the
--     chat mode they were generated under (today these live only in the
--     browser — see DESIGN.md §3.2). All new columns are nullable or have
--     defaults, so existing rows keep working.

alter table public.profiles
  add column if not exists custom_instructions text,
  add column if not exists avatar_url text,
  add column if not exists default_chat_mode text not null default 'smart',
  add column if not exists default_thinking text not null default 'fast';

alter table public.messages
  add column if not exists thinking text,
  add column if not exists sources jsonb not null default '[]'::jsonb,
  add column if not exists attachments jsonb not null default '[]'::jsonb,
  add column if not exists mode text not null default 'smart';

-- sources: [{ title, url, snippet? }]  (grounding sources, max ~20 in code)
-- attachments: [{ name, type, size, storage_path? }]  (bytes in Storage)
-- mode: 'fast' | 'smart' | 'deep' — validated in code, not by CHECK,
--   so a future mode never needs a migration to land.
