-- ANVIX AI — migration 0005: BYOK keys (encrypted at rest)
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0004. Idempotent — safe to re-run.
-- READ DESIGN.md §7 BEFORE TOUCHING THIS TABLE.
--
-- A provider API key is a bearer credential. It is NEVER stored in
-- plaintext: the server route encrypts it with AES-256-GCM
-- (lib/supabase/byok-crypto.ts, key = BYOK_ENCRYPTION_KEY env var,
-- server-only) and stores only the ciphertext below. The browser sends
-- the key once over HTTPS to POST /api/user-keys and never sees it again.
-- GET /api/user-keys returns provider / label / last-4 hint / validity.
--
-- Defense in depth:
--   1. RLS: owner-only policies.
--   2. Column-level REVOKE: even the owning user cannot SELECT the
--      ciphertext through PostgREST. Only the service-role client (used
--      by the API route) can read it.
--   3. No key is ever logged. Only `key_hint` (last 4 chars) is shown.
--
-- ROTATION WARNING: if BYOK_ENCRYPTION_KEY is ever rotated, every row
-- must be re-encrypted (decrypt with the old key, encrypt with the new
-- one) in a one-off script. Never rotate it casually.

create table if not exists public.user_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('gemini', 'groq', 'openrouter')),
  label text,
  encrypted_key text not null,
  key_hint text,
  is_valid boolean not null default true,
  last_validated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

create index if not exists idx_user_api_keys_user
  on public.user_api_keys (user_id);

alter table public.user_api_keys enable row level security;

drop policy if exists "user_api_keys: own rows" on public.user_api_keys;
create policy "user_api_keys: own rows" on public.user_api_keys
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Even the owner cannot read the ciphertext via the API. The service-role
-- client used by /api/user-keys bypasses RLS and this revoke.
revoke select (encrypted_key) on public.user_api_keys from authenticated;
