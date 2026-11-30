-- ANVIX AI — migration 0018: missing schema.sql sections
-- (assistants, memories, google_connections, api_keys + verify/touch_api_key)
--
-- Run after 0017. Idempotent — safe to re-run. Run in the Supabase SQL
-- Editor on the ANVIX project ONLY (ref blhmsgqggprlujkjkyke). NEVER run
-- against the SkillGrid project (ref afyprzeoadhsaojbqmgf).
--
-- WHY IT EXISTS
--   Step 1 live-state verification (2026-11-30, SQL Editor, ANVIX
--   project) proved the live database never received the afternoon
--   2026-11-22 sections of schema.sql (now frozen as 0001_base.sql):
--   Q1 listed only 19 public tables — assistants, memories,
--   google_connections and api_keys are MISSING live — and Q4 showed
--   verify_api_key() and touch_api_key() are MISSING live (only
--   handle_new_user, increment_usage, get_share_comments,
--   get_shared_resource, match_rag_chunks exist). The old schema.sql
--   was a rolling accumulator appended through the day while the live
--   apply happened at an unknown time, so those sections never landed.
--
-- WHAT IT CREATES (verbatim extracts from 0001_base.sql — no hand edits
--   except this header; every statement is idempotent as in the source)
--   1. public.assistants + 2 indexes + RLS + 2 policies
--   2. public.google_connections + RLS + 1 policy
--   3. public.memories + 1 index + RLS + 1 policy
--   4. public.api_keys + 2 indexes + RLS + 1 policy + key_prefix column
--      (code selects key_prefix — lib/api-keys.ts)
--   5. public.verify_api_key() + public.touch_api_key()
--      (SECURITY DEFINER; the narrow RLS exception for key verification)
--
-- NOT IN HERE (covered elsewhere, do not duplicate):
--   - profiles.custom_instructions — migration 0002 (applied live).
--   - research_runs — migration 0013 (mirror of the 0001 section).
--   - shares / share_comments / share_reports — migration 0014.
--   - conversations.folder/tags — migration 0012.
--   - profiles.provider — migration 0016.
--   - telegram_link_codes — migration 0015.
--
-- CODE THAT NEEDS THESE OBJECTS (all verified 2026-11-30):
--   assistants: app/api/assistants/copy/route.ts, app/api/chat/route.ts,
--     lib/supabase/assistants-memory.ts
--   memories: app/api/chat/route.ts, app/api/memory/extract/route.ts,
--     lib/supabase/assistants-memory.ts
--   google_connections: app/api/integrations/google/complete/route.ts
--   api_keys + verify/touch_api_key: lib/api-keys.ts,
--     app/api/v1/keys/[id]/revoke/route.ts
--

create table if not exists public.assistants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text not null default '',
  instructions text not null default '',
  -- Reference file ids (upload/RAG plumbing). No stored-file plumbing
  -- exists in this base, so this is a reserved column: the chat route
  -- loads instructions + tools only, and ignores file_ids until a
  -- file store lands. Never claim files are attached when they are not.
  file_ids jsonb not null default '[]'::jsonb,
  -- Tool ids the assistant may use. Only "web" (web grounding, already
  -- in the chat route) is honoured today; unknown ids are ignored.
  tools_enabled jsonb not null default '["web"]'::jsonb,
  -- Chat mode the assistant prefers: fast | smart | deep. Null = the
  -- chat's own mode picker decides.
  mode text check (mode is null or mode in ('fast', 'smart', 'deep')),
  is_public boolean not null default false,
  -- Short token for the public share/copy link. Owner-only rows have
  -- one too, so flipping private -> public never needs a migration.
  share_token text not null unique
    default encode(gen_random_bytes(12), 'hex'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------- google_connections
-- One row per user. Tokens are AES-256-GCM encrypted server-side
-- (lib/google/crypto.ts) before they reach this table — plaintext tokens
-- are never stored. `access_token_encrypted` is short-lived (1h); the
-- refresh token is what survives, and it is re-encrypted on refresh.

create table if not exists public.google_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  provider text not null default 'google',
  encrypted_refresh_token text not null,
  encrypted_access_token text,
  access_token_expires_at timestamptz,
  scope text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_assistants_owner_updated
  on public.assistants (owner_id, updated_at desc);
create index if not exists idx_assistants_public
  on public.assistants (is_public, updated_at desc)
  where is_public;

create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  fact text not null,
  source_chat_id uuid references public.conversations (id) on delete set null,
  confidence numeric not null default 0.5
    check (confidence >= 0 and confidence <= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_memories_user_created
  on public.memories (user_id, created_at desc);

alter table public.assistants enable row level security;
alter table public.memories enable row level security;

-- Assistants: owners manage their own rows; anyone may read public ones
-- (that is what makes a share link work); copying is done server-side
-- in /api/assistants/copy, which inserts a fresh owner row.
drop policy if exists "assistants: own rows" on public.assistants;
create policy "assistants: own rows" on public.assistants
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "assistants: public read" on public.assistants;
create policy "assistants: public read" on public.assistants
  for select using (is_public = true);

drop policy if exists "memories: own rows" on public.memories;
create policy "memories: own rows" on public.memories
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter table public.google_connections enable row level security;

drop policy if exists "google_connections: own row" on public.google_connections;
create policy "google_connections: own row" on public.google_connections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ----------------------------------------------------------------- api_keys
-- Public API keys. Only the SHA-256 hash is stored — the plaintext key
-- (`anvix_live_...`) is shown to its owner exactly once, at creation.
-- Until BYOK lands, every key draws on the app's shared Gemini quota, so
-- each key has a strict per-minute limit and a hard daily cap (see
-- docs/public-api.md). Revocation is `revoked_at is not null`.
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  key_hash text not null unique,
  name text not null default 'Default key',
  scopes text[] not null default '{chat}',
  rate_limit_per_min integer not null default 30,
  daily_cap integer not null default 100,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_api_keys_user_created
  on public.api_keys (user_id, created_at desc);
create index if not exists idx_api_keys_hash
  on public.api_keys (key_hash);

alter table public.api_keys enable row level security;

drop policy if exists "api_keys: own rows" on public.api_keys;
create policy "api_keys: own rows" on public.api_keys
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================ public API key verification (2026-11-22) ===
-- API keys are verified by hash, but no caller is signed in when a key
-- arrives — so RLS ("own rows") cannot see the row. These SECURITY
-- DEFINER functions are the narrow exception: they take a SHA-256 hash
-- and return only the owner id + limits, never the hash itself, and they
-- update last_used_at. Revoked keys return no row.
alter table if exists public.api_keys
  add column if not exists key_prefix text not null default '';

create or replace function public.verify_api_key(p_key_hash text)
returns table (
  key_id uuid,
  owner_id uuid,
  scopes text[],
  rate_limit_per_min integer,
  daily_cap integer
)
language sql
security definer
set search_path = public
as $$
  select id, user_id, scopes, rate_limit_per_min, daily_cap
  from public.api_keys
  where key_hash = p_key_hash
    and revoked_at is null;
$$;

create or replace function public.touch_api_key(p_key_hash text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.api_keys
  set last_used_at = now()
  where key_hash = p_key_hash
    and revoked_at is null;
$$;
