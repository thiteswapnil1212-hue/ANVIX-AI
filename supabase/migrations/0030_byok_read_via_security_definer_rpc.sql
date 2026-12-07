-- ANVIX AI — migration 0030: BYOK read path through a narrow
-- SECURITY DEFINER function (B-P1-2)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE OR REPLACE, REVOKE/GRANT).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code first. Safe in either order: before
-- the live apply the RPC does not exist yet, so the read returns
-- null and the caller falls back to the shared key — exactly
-- today's behaviour under the revoke. After the apply, the read
-- works and GET /api/byok reports hasKey: true for a stored key.
--
-- WHY IT EXISTS (audit B-P1-2, 2026-12-07)
--   Migration 0005 revokes SELECT (encrypted_key) from
--   `authenticated` ("Only the service-role client … can read
--   it"), but the only read path — lib/byok/key-resolution.ts
--   fetchStoredByokKey — selects that column through an authed
--   (anon-key + Bearer token) client, i.e. as `authenticated`.
--   The select fails (42501), the fetch returns null on every
--   failure path, GET /api/byok reports hasKey: false, and every
--   chat silently falls back to the shared key. A user can save a
--   key, see "saved", and never actually use it — with no
--   user-visible signal. The write path is unaffected (the revoke
--   is SELECT-only), which is exactly why the bug stays invisible.
--
-- DESIGN CHOICE (a): read the ciphertext through a narrow
-- SECURITY DEFINER function — the same pattern as verify_api_key
-- (0001) — and KEEP the 0005 revoke.
--   - The function returns only the caller's own row
--     (auth.uid() = p_user_id inside the function, so passing
--     another user's id returns zero rows) and only the four
--     columns the read path needs. It is granted to `authenticated`
--     only — never anon, never public.
--   - Alternative (b) — dropping the column revoke and relying on
--     the own-rows RLS policy — was rejected: the revoke is
--     defence in depth (a stolen token or an XSS'd browser client
--     must not be able to SELECT the ciphertext through PostgREST
--     even for the owner's own row), and the 0005 comment's intent
--     was always "the ciphertext is not directly selectable".
--   - The 0005 comment's wording ("Only the service-role client
--     can read it") was never true in code — no code path reads
--     with the service-role client. It is corrected HERE and in
--     the code comments (lib/byok/key-resolution.ts), never by
--     editing 0005 itself: the single read path is now this RPC,
--     called through the caller's own authed client.
--   - The 0005 revoke is re-issued below so this file states the
--     whole design in one place.
--   - NOT folded in: the BYOK crypto merge (Dec 4 P2-20, gated
--     G-08) — two incompatible AES-256-GCM formats sharing
--     BYOK_ENCRYPTION_KEY. This RPC returns the ciphertext exactly
--     as stored; decryption stays in lib/byok/crypto.ts.

-- The single read path for a stored BYOK key. Narrow by design:
-- one user, one provider, four columns, own row only.
create or replace function public.get_own_byok_key(
  p_user_id uuid,
  p_provider text
)
returns table (
  encrypted_key text,
  key_hint text,
  is_valid boolean,
  last_validated_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select encrypted_key, key_hint, is_valid, last_validated_at
  from public.user_api_keys
  where user_id = p_user_id
    and provider = p_provider
    and auth.uid() = p_user_id;
$$;

-- Least privilege: only signed-in callers may execute it (anon
-- has no uid, so it could never read a row anyway — but it must
-- not even be able to call the function).
revoke execute on function public.get_own_byok_key(uuid, text)
  from public;
grant execute on function public.get_own_byok_key(uuid, text)
  to authenticated;

-- The 0005 column revoke stays: the ciphertext is never directly
-- selectable through PostgREST, by anyone — the RPC above is the
-- only way to read it. Re-issued here so the design is stated in
-- one file.
revoke select (encrypted_key) on public.user_api_keys from authenticated;
