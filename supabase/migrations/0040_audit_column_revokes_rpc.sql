-- ANVIX AI — migration 0040: column REVOKEs + narrow RPCs (audit 2026-12-31)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE OR REPLACE, REVOKE/GRANT,
-- DROP POLICY IF EXISTS + CREATE POLICY).
-- Run AFTER 0039.
--
-- ⚠️ GATED — DO NOT RUN until ALL of these app changes are deployed
-- (each current code path writes/reads through the user JWT and
-- would break the moment the matching REVOKE lands):
--   1. lib/api-keys.ts createApiKey: insert ONLY
--      (user_id, key_hash, key_prefix, name) — caps/scopes come from
--      column defaults + the 0039 guard trigger.
--      revokeApiKey: call rpc revoke_own_api_key(p_key_id) instead
--      of updating revoked_at.
--      verifyApiKey: verify through the service-role client
--      (serviceSupabase, like touch_api_key already does) and fail
--      closed when it is not configured — anon EXECUTE is revoked.
--      Confirm SUPABASE_SERVICE_ROLE_KEY is set in production first.
--   2. lib/google/connections.ts: loadGoogleConnection via rpc
--      get_own_google_connection(); saveGoogleConnection via rpc
--      save_own_google_connection(...). deleteGoogleConnection
--      unchanged (row delete stays owner-policy).
--   3. lib/mcp/connections.ts: loadRow via rpc
--      get_own_mcp_connection(p_server_id); saveMcpPat via rpc
--      save_own_mcp_pat(...); recordMcpToolCall via rpc
--      record_mcp_tool_call(...). setMcpEnabled / delete /
--      listRecentMcpToolCalls unchanged.
--   4. app/api/notifications/telegram/link-code/route.ts: mint via
--      rpc mint_telegram_link_code(p_code) (returns expires_at;
--      unique-violation still surfaces as 23505 for the retry loop).
--   5. app/api/byok/route.ts POST: store via rpc
--      save_own_byok_key(p_provider, p_encrypted_key, p_key_hint)
--      instead of the user_api_keys upsert.
--   6. lib/supabase/assistants-memory.ts
--      fetchPublicAssistantByShareToken: via rpc
--      get_public_assistant_by_share_token(p_share_token) (returns
--      no owner_id / share_token — adapt mapAssistantRow input).
-- Until then, 0039 already closes the exploitable halves (caps
-- trigger, shares/linked ownership, view, function grants); this
-- file is the defence-in-depth layer (ciphertext not selectable,
-- audit/codes not owner-writable, verify oracle service-only).
--
-- WHAT IT FIXES (part-5 finding ids)
--   F-01 api_keys: owner cannot UPDATE/INSERT caps, scopes,
--        revoked_at, hash, last_used_at (column REVOKE; revoke via
--        RPC, creation values from defaults/trigger).
--   F-03 google/mcp ciphertext: SELECT/INSERT/UPDATE revoked from
--        authenticated/anon/PUBLIC; read+save only via own-row
--        SECURITY DEFINER RPCs (the 0030 BYOK pattern).
--   F-04 mcp_tool_calls: SELECT-own only; inserts via RPC that
--        forces user_id = auth.uid(); no owner UPDATE/DELETE.
--   F-11 telegram_link_codes: SELECT-own only; mint via RPC that
--        forces user_id + 10-minute expiry + unused.
--   F-13 verify_api_key: EXECUTE service_role only.
--   F-15 assistants: anon cannot SELECT share_token/owner_id and
--        the public-read policy is authenticated-only; signed-out
--        share links resolve through a token RPC returning safe
--        columns. (Signed-in listing of public assistants remains
--        by design — copy flow reads through it.)
--   F-01-adjacent user_api_keys: is_valid / last_validated_at /
--        encrypted_key not owner-writable; save via RPC.

-- ---------------------------------------------------------------- F-01
create or replace function public.revoke_own_api_key(p_key_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    return false;
  end if;
  update public.api_keys
  set revoked_at = now()
  where id = p_key_id
    and user_id = auth.uid()
    and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;
revoke execute on function public.revoke_own_api_key(uuid) from public;
revoke execute on function public.revoke_own_api_key(uuid) from anon;
grant execute on function public.revoke_own_api_key(uuid) to authenticated;

revoke update (id, user_id, key_hash, key_prefix, scopes,
               rate_limit_per_min, daily_cap, last_used_at,
               revoked_at, created_at)
  on public.api_keys from authenticated;
revoke update (id, user_id, key_hash, key_prefix, scopes,
               rate_limit_per_min, daily_cap, last_used_at,
               revoked_at, created_at)
  on public.api_keys from anon;
revoke insert (scopes, rate_limit_per_min, daily_cap,
               last_used_at, revoked_at, created_at)
  on public.api_keys from authenticated;
revoke insert (scopes, rate_limit_per_min, daily_cap,
               last_used_at, revoked_at, created_at)
  on public.api_keys from anon;

-- ---------------------------------------------------------------- F-13
revoke execute on function public.verify_api_key(text) from public;
revoke execute on function public.verify_api_key(text) from anon;
revoke execute on function public.verify_api_key(text) from authenticated;
grant execute on function public.verify_api_key(text) to service_role;

-- ---------------------------------------------------------------- F-03
create or replace function public.get_own_google_connection()
returns table (
  encrypted_refresh_token text,
  encrypted_access_token text,
  access_token_expires_at timestamptz,
  scope text
)
language sql
security definer
set search_path = public
as $$
  select encrypted_refresh_token, encrypted_access_token,
         access_token_expires_at, scope
  from public.google_connections
  where user_id = auth.uid();
$$;
revoke execute on function public.get_own_google_connection() from public;
revoke execute on function public.get_own_google_connection() from anon;
grant execute on function public.get_own_google_connection() to authenticated;

create or replace function public.save_own_google_connection(
  p_encrypted_refresh_token text,
  p_encrypted_access_token text,
  p_access_token_expires_at timestamptz,
  p_scope text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or p_encrypted_refresh_token is null
     or char_length(p_encrypted_refresh_token) < 1 then
    return false;
  end if;
  insert into public.google_connections (
    user_id, provider, encrypted_refresh_token,
    encrypted_access_token, access_token_expires_at, scope, updated_at
  ) values (
    auth.uid(), 'google', p_encrypted_refresh_token,
    p_encrypted_access_token, p_access_token_expires_at,
    coalesce(p_scope, ''), now()
  )
  on conflict (user_id) do update set
    provider = 'google',
    encrypted_refresh_token = excluded.encrypted_refresh_token,
    encrypted_access_token = excluded.encrypted_access_token,
    access_token_expires_at = excluded.access_token_expires_at,
    scope = excluded.scope,
    updated_at = now();
  return true;
end;
$$;
revoke execute on function public.save_own_google_connection(text, text, timestamptz, text) from public;
revoke execute on function public.save_own_google_connection(text, text, timestamptz, text) from anon;
grant execute on function public.save_own_google_connection(text, text, timestamptz, text) to authenticated;

revoke select (encrypted_refresh_token, encrypted_access_token)
  on public.google_connections from authenticated;
revoke select (encrypted_refresh_token, encrypted_access_token)
  on public.google_connections from anon;
revoke select (encrypted_refresh_token, encrypted_access_token)
  on public.google_connections from public;
revoke insert (encrypted_refresh_token, encrypted_access_token)
  on public.google_connections from authenticated;
revoke insert (encrypted_refresh_token, encrypted_access_token)
  on public.google_connections from anon;
revoke update (encrypted_refresh_token, encrypted_access_token)
  on public.google_connections from authenticated;
revoke update (encrypted_refresh_token, encrypted_access_token)
  on public.google_connections from anon;

create or replace function public.get_own_mcp_connection(p_server_id text)
returns table (
  server_id text,
  server_url text,
  encrypted_access_token text,
  enabled boolean,
  updated_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select server_id, server_url, encrypted_access_token,
         enabled, updated_at
  from public.mcp_connections
  where user_id = auth.uid()
    and server_id = p_server_id;
$$;
revoke execute on function public.get_own_mcp_connection(text) from public;
revoke execute on function public.get_own_mcp_connection(text) from anon;
grant execute on function public.get_own_mcp_connection(text) to authenticated;

create or replace function public.save_own_mcp_pat(
  p_server_id text,
  p_server_url text,
  p_encrypted_access_token text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or p_server_id is null
     or char_length(p_server_id) not between 1 and 100
     or p_server_url is null
     or p_server_url !~ '^https://'
     or p_encrypted_access_token is null
     or char_length(p_encrypted_access_token) < 1 then
    return false;
  end if;
  insert into public.mcp_connections (
    user_id, server_id, server_url, encrypted_access_token,
    enabled, updated_at
  ) values (
    auth.uid(), p_server_id, p_server_url,
    p_encrypted_access_token, true, now()
  )
  on conflict (user_id, server_id) do update set
    server_url = excluded.server_url,
    encrypted_access_token = excluded.encrypted_access_token,
    enabled = true,
    updated_at = now();
  return true;
end;
$$;
revoke execute on function public.save_own_mcp_pat(text, text, text) from public;
revoke execute on function public.save_own_mcp_pat(text, text, text) from anon;
grant execute on function public.save_own_mcp_pat(text, text, text) to authenticated;

revoke select (encrypted_access_token, encrypted_refresh_token)
  on public.mcp_connections from authenticated;
revoke select (encrypted_access_token, encrypted_refresh_token)
  on public.mcp_connections from anon;
revoke select (encrypted_access_token, encrypted_refresh_token)
  on public.mcp_connections from public;
revoke insert (encrypted_access_token, encrypted_refresh_token)
  on public.mcp_connections from authenticated;
revoke insert (encrypted_access_token, encrypted_refresh_token)
  on public.mcp_connections from anon;
revoke update (encrypted_access_token, encrypted_refresh_token)
  on public.mcp_connections from authenticated;
revoke update (encrypted_access_token, encrypted_refresh_token)
  on public.mcp_connections from anon;

-- ---------------------------------------------------------------- F-04
drop policy if exists "mcp_tool_calls: own rows" on public.mcp_tool_calls;
drop policy if exists "mcp_tool_calls: own rows read-only" on public.mcp_tool_calls;
create policy "mcp_tool_calls: own rows read-only" on public.mcp_tool_calls
  for select using (auth.uid() = user_id);
revoke insert, update, delete on public.mcp_tool_calls from authenticated;
revoke insert, update, delete on public.mcp_tool_calls from anon;
revoke insert, update, delete on public.mcp_tool_calls from public;

create or replace function public.record_mcp_tool_call(
  p_server_id text,
  p_tool_name text,
  p_classification text,
  p_outcome text,
  p_duration_ms integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or p_classification not in ('read', 'write')
     or p_outcome not in ('success', 'error')
     or char_length(coalesce(p_server_id, '')) not between 1 and 100
     or char_length(coalesce(p_tool_name, '')) not between 1 and 200 then
    return false;
  end if;
  insert into public.mcp_tool_calls (
    user_id, server_id, tool_name, classification,
    approved_by, outcome, duration_ms
  ) values (
    auth.uid(), p_server_id, p_tool_name, p_classification,
    'auto', p_outcome, greatest(coalesce(p_duration_ms, 0), 0)
  );
  return true;
end;
$$;
revoke execute on function public.record_mcp_tool_call(text, text, text, text, integer) from public;
revoke execute on function public.record_mcp_tool_call(text, text, text, text, integer) from anon;
grant execute on function public.record_mcp_tool_call(text, text, text, text, integer) to authenticated;

-- ---------------------------------------------------------------- F-11
drop policy if exists "telegram_link_codes: own rows" on public.telegram_link_codes;
drop policy if exists "telegram_link_codes: own rows read-only" on public.telegram_link_codes;
create policy "telegram_link_codes: own rows read-only" on public.telegram_link_codes
  for select using (auth.uid() = user_id);
revoke insert, update, delete on public.telegram_link_codes from authenticated;
revoke insert, update, delete on public.telegram_link_codes from anon;
revoke insert, update, delete on public.telegram_link_codes from public;

create or replace function public.mint_telegram_link_code(p_code text)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if auth.uid() is null or p_code !~ '^[A-Za-z0-9]{8}$' then
    raise exception 'mint_telegram_link_code: sign-in and an 8-character code required';
  end if;
  insert into public.telegram_link_codes (code, user_id, expires_at, used_at)
  values (p_code, auth.uid(), v_expires, null);
  return v_expires;
end;
$$;
revoke execute on function public.mint_telegram_link_code(text) from public;
revoke execute on function public.mint_telegram_link_code(text) from anon;
grant execute on function public.mint_telegram_link_code(text) to authenticated;

-- ------------------------------------------------------- user_api_keys save
create or replace function public.save_own_byok_key(
  p_provider text,
  p_encrypted_key text,
  p_key_hint text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or p_provider not in ('gemini', 'groq', 'openrouter')
     or p_encrypted_key is null
     or char_length(p_encrypted_key) < 1 then
    return false;
  end if;
  insert into public.user_api_keys (
    user_id, provider, encrypted_key, key_hint,
    is_valid, last_validated_at, updated_at
  ) values (
    auth.uid(), p_provider, p_encrypted_key, p_key_hint,
    true, now(), now()
  )
  on conflict (user_id, provider) do update set
    encrypted_key = excluded.encrypted_key,
    key_hint = excluded.key_hint,
    is_valid = true,
    last_validated_at = now(),
    updated_at = now();
  return true;
end;
$$;
revoke execute on function public.save_own_byok_key(text, text, text) from public;
revoke execute on function public.save_own_byok_key(text, text, text) from anon;
grant execute on function public.save_own_byok_key(text, text, text) to authenticated;

revoke insert (encrypted_key, is_valid, last_validated_at)
  on public.user_api_keys from authenticated;
revoke insert (encrypted_key, is_valid, last_validated_at)
  on public.user_api_keys from anon;
revoke update (encrypted_key, is_valid, last_validated_at)
  on public.user_api_keys from authenticated;
revoke update (encrypted_key, is_valid, last_validated_at)
  on public.user_api_keys from anon;

-- ---------------------------------------------------------------- F-15
create or replace function public.get_public_assistant_by_share_token(
  p_share_token text
)
returns table (
  id uuid,
  name text,
  description text,
  instructions text,
  file_ids jsonb,
  tools_enabled jsonb,
  mode text,
  is_public boolean,
  created_at timestamptz,
  updated_at timestamptz,
  origin text
)
language sql
security definer
set search_path = public
as $$
  select id, name, description, instructions, file_ids,
         tools_enabled, mode, is_public, created_at, updated_at, origin
  from public.assistants
  where share_token = p_share_token
    and is_public = true
    and char_length(coalesce(p_share_token, '')) >= 16;
$$;
revoke execute on function public.get_public_assistant_by_share_token(text) from public;
grant execute on function public.get_public_assistant_by_share_token(text)
  to anon, authenticated;

drop policy if exists "assistants: public read" on public.assistants;
create policy "assistants: public read" on public.assistants
  for select to authenticated using (is_public = true);
revoke select (share_token, owner_id) on public.assistants from anon;
revoke select (share_token, owner_id) on public.assistants from public;
