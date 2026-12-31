-- ANVIX AI — migration 0039: DB audit hardening (audit 2026-12-31, part 5)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (DROP POLICY/TRIGGER IF EXISTS, DO-block
-- constraint guards, REVOKE/GRANT, CREATE OR REPLACE).
-- Run AFTER 0038. 0037 (conversations.deleted_at) is independent of
-- this file; run 0037 before 0041 so the purge can see the column.
-- Deploy order: SAFE to run before any app deploy — nothing here
-- removes a column/privilege the current app uses. The gated
-- column-REVOKE + RPC switches are in 0040 (do NOT run 0040 until
-- its app changes are deployed). Purge scheduling is 0041.
--
-- WHAT IT FIXES (part-5 finding ids)
--   F-01 api_keys self-escalation: caps/scopes are clamped, CHECKed,
--        and a guard trigger forces insert values + makes limits,
--        scopes, hash and revocation immutable/one-way for any
--        authenticated caller. key_hash is no longer selectable.
--   F-02 usage_monthly view: security_invoker + anon/PUBLIC revoked.
--   F-05 derived signals: counter/label bounds (owner-write itself
--        is retained — the app syncs these with the user JWT and
--        impact is self-only; see report).
--   F-09 shares: INSERT now requires owning the linked chat/project;
--        owner/token/resource immutable, revoke one-way (trigger).
--   F-10 linked ownership: rag_chunks, assistant_files, memories.
--   F-12 handle_new_user EXECUTE revoked from PUBLIC/anon/authenticated.
--   F-13 verify_api_key: hash-format guard (full service-role-only
--        revocation is gated in 0040).
--   F-14 match_rag_chunks: SECURITY INVOKER + authenticated-only.
--   F-16 constraint bundle (NOT VALID where existing rows are
--        unverified — still enforced on every new/updated row).
--   F-17 redundant indexes dropped; missing FK/recency indexes added.
--   F-19 messages.pinned / follow_ups backfilled + NOT NULL.
--   F-20 updated_at auto-maintained by trigger on every table that
--        has the column.
--   F-01-adjacent: assistants.origin value CHECK + update-immutable;
--        profiles.provider update-immutable once set.

-- ---------------------------------------------------------------- F-02
-- Plain views run as the view owner and skip the base table's RLS.
-- security_invoker makes the caller's RLS (own rows) apply; anon and
-- PUBLIC lose SELECT entirely, authenticated keeps own-row reads.
alter view public.usage_monthly set (security_invoker = true);
revoke select on public.usage_monthly from public;
revoke select on public.usage_monthly from anon;
grant select on public.usage_monthly to authenticated;

-- ---------------------------------------------------------------- F-12
-- Trigger function: revoking EXECUTE does not stop the auth trigger
-- firing (triggers run as the table owner); it only removes the
-- pointless PUBLIC execute grant every definer function starts with.
revoke execute on function public.handle_new_user() from public;
revoke execute on function public.handle_new_user() from anon;
revoke execute on function public.handle_new_user() from authenticated;

-- ---------------------------------------------------------------- F-14
-- Own-rows read needs no definer rights: RLS on rag_chunks /
-- rag_documents plus the auth.uid() filters do the work. INVOKER +
-- authenticated-only removes the anon hnsw-scan surface and the
-- PUBLIC-grant trap a future edit could fall into.
create or replace function public.match_rag_chunks(
  query_embedding vector(768),
  match_count int default 5,
  filter_space_id uuid default null
)
returns table (
  id uuid,
  document_id uuid,
  content text,
  similarity float
)
language sql
security invoker
set search_path = public
as $$
  select
    rc.id,
    rc.document_id,
    rc.content,
    1 - (rc.embedding <=> query_embedding) as similarity
  from public.rag_chunks rc
  join public.rag_documents rd on rd.id = rc.document_id
  where rc.user_id = auth.uid()
    and rd.user_id = auth.uid()
    and rc.embedding is not null
    and (
      (filter_space_id is null and rd.space_id is null)
      or (filter_space_id is not null and rd.space_id = filter_space_id)
    )
  order by rc.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 100);
$$;
revoke execute on function public.match_rag_chunks(vector, int, uuid) from public;
revoke execute on function public.match_rag_chunks(vector, int, uuid) from anon;
grant execute on function public.match_rag_chunks(vector, int, uuid) to authenticated;

-- ---------------------------------------------------------------- F-13
-- Only a well-formed SHA-256 hex hash can ever match; reject anything
-- else inside the function. (0040 revokes anon/authenticated EXECUTE
-- once the app verifies through the service-role client.)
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
  where p_key_hash ~ '^[0-9a-f]{64}$'
    and key_hash = p_key_hash
    and revoked_at is null;
$$;

-- ---------------------------------------------------------------- F-01
-- Clamp any already-escalated rows back to the app ceilings
-- (lib/ui-limits.ts: 30/min, 100/day, scopes {chat}) before CHECKs.
update public.api_keys
set rate_limit_per_min = least(greatest(rate_limit_per_min, 1), 30),
    daily_cap = least(greatest(daily_cap, 1), 100),
    scopes = array['chat']
where rate_limit_per_min < 1 or rate_limit_per_min > 30
   or daily_cap < 1 or daily_cap > 100
   or scopes is null
   or cardinality(scopes) < 1
   or not (scopes <@ array['chat']);

-- The hash is a credential equivalent for verify_api_key; the app
-- never selects it (list/create select prefix + metadata only).
revoke select (key_hash) on public.api_keys from authenticated;
revoke select (key_hash) on public.api_keys from anon;
revoke select (key_hash) on public.api_keys from public;

-- Guard: an authenticated caller (auth.uid() present) can create a
-- key and rename/revoke it, nothing else. Service role / SQL editor
-- (auth.uid() null) keep full control for future tier changes.
create or replace function public.guard_api_keys()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.scopes := array['chat'];
    new.rate_limit_per_min := 30;
    new.daily_cap := 100;
    new.revoked_at := null;
    new.last_used_at := null;
    return new;
  end if;
  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.key_hash is distinct from old.key_hash
     or new.key_prefix is distinct from old.key_prefix
     or new.scopes is distinct from old.scopes
     or new.rate_limit_per_min is distinct from old.rate_limit_per_min
     or new.daily_cap is distinct from old.daily_cap
     or new.last_used_at is distinct from old.last_used_at
     or new.created_at is distinct from old.created_at then
    raise exception 'api_keys: limits, scopes and hash are not owner-writable';
  end if;
  if old.revoked_at is not null
     and new.revoked_at is distinct from old.revoked_at then
    raise exception 'api_keys: a revoked key cannot be un-revoked';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_api_keys() from public;
revoke execute on function public.guard_api_keys() from anon;
revoke execute on function public.guard_api_keys() from authenticated;
drop trigger if exists trg_guard_api_keys on public.api_keys;
create trigger trg_guard_api_keys
  before insert or update on public.api_keys
  for each row execute function public.guard_api_keys();

-- ---------------------------------------------------------------- F-09
-- Split the FOR ALL policy: INSERT must point at a chat/project the
-- caller owns; SELECT/DELETE stay owner-only; UPDATE stays
-- owner-only so revoking a dangling share (resource deleted) still
-- works — the trigger below freezes the link identity instead.
drop policy if exists "shares: owner only" on public.shares;
drop policy if exists "shares: owner reads" on public.shares;
create policy "shares: owner reads" on public.shares
  for select using (auth.uid() = owner_id);
drop policy if exists "shares: owner creates own resource" on public.shares;
create policy "shares: owner creates own resource" on public.shares
  for insert with check (
    auth.uid() = owner_id
    and (
      (resource_type = 'chat' and exists (
        select 1 from public.conversations c
        where c.id = resource_id and c.user_id = auth.uid()))
      or (resource_type = 'project' and exists (
        select 1 from public.projects p
        where p.id = resource_id and p.user_id = auth.uid()))
    )
  );
drop policy if exists "shares: owner updates" on public.shares;
create policy "shares: owner updates" on public.shares
  for update using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);
drop policy if exists "shares: owner deletes" on public.shares;
create policy "shares: owner deletes" on public.shares
  for delete using (auth.uid() = owner_id);

create or replace function public.guard_shares()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.revoked := false;
    return new;
  end if;
  if new.id is distinct from old.id
     or new.owner_id is distinct from old.owner_id
     or new.resource_type is distinct from old.resource_type
     or new.resource_id is distinct from old.resource_id
     or new.token is distinct from old.token
     or new.created_at is distinct from old.created_at then
    raise exception 'shares: link identity is immutable';
  end if;
  if old.revoked and not new.revoked then
    raise exception 'shares: a revoked share cannot be un-revoked';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_shares() from public;
revoke execute on function public.guard_shares() from anon;
revoke execute on function public.guard_shares() from authenticated;
drop trigger if exists trg_guard_shares on public.shares;
create trigger trg_guard_shares
  before insert or update on public.shares
  for each row execute function public.guard_shares();

-- ---------------------------------------------------------------- F-10
-- Both-sides ownership, mirroring space_conversations (0003) and
-- messages (0034).
drop policy if exists "rag_chunks: own rows" on public.rag_chunks;
create policy "rag_chunks: own rows" on public.rag_chunks
  for all
  using (
    auth.uid() = user_id
    and exists (select 1 from public.rag_documents d
                where d.id = document_id and d.user_id = auth.uid())
  )
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.rag_documents d
                where d.id = document_id and d.user_id = auth.uid())
  );

drop policy if exists "assistant_files: own rows" on public.assistant_files;
create policy "assistant_files: own rows" on public.assistant_files
  for all
  using (
    auth.uid() = user_id
    and exists (select 1 from public.custom_assistants a
                where a.id = assistant_id and a.user_id = auth.uid())
  )
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.custom_assistants a
                where a.id = assistant_id and a.user_id = auth.uid())
  );

-- Memories: reads stay own-row; writes may only cite own chats
-- (also closes the UUID-existence oracle on source_chat_id).
drop policy if exists "memories: own rows" on public.memories;
create policy "memories: own rows" on public.memories
  for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      source_chat_id is null
      or exists (select 1 from public.conversations c
                 where c.id = source_chat_id and c.user_id = auth.uid())
    )
  );

-- ------------------------------------------------- origin/provider guards
create or replace function public.guard_assistants_origin()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is not null
     and new.origin is distinct from old.origin then
    raise exception 'assistants: origin is immutable';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_assistants_origin() from public;
revoke execute on function public.guard_assistants_origin() from anon;
revoke execute on function public.guard_assistants_origin() from authenticated;
drop trigger if exists trg_guard_assistants_origin on public.assistants;
create trigger trg_guard_assistants_origin
  before update on public.assistants
  for each row execute function public.guard_assistants_origin();

create or replace function public.guard_profiles_provider()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is not null
     and old.provider is not null
     and new.provider is distinct from old.provider then
    raise exception 'profiles: provider is set at sign-up';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_profiles_provider() from public;
revoke execute on function public.guard_profiles_provider() from anon;
revoke execute on function public.guard_profiles_provider() from authenticated;
drop trigger if exists trg_guard_profiles_provider on public.profiles;
create trigger trg_guard_profiles_provider
  before update on public.profiles
  for each row execute function public.guard_profiles_provider();

-- ------------------------------------------------------- F-05/F-16 checks
-- Clamp negatives first so the counter CHECKs can validate.
update public.ranking_arm_stats
set successes = greatest(successes, 0),
    failures = greatest(failures, 0),
    impressions = greatest(impressions, 0),
    taps = greatest(taps, 0)
where successes < 0 or failures < 0 or impressions < 0 or taps < 0;
update public.mcp_tool_calls set duration_ms = 0 where duration_ms < 0;

do $$
declare
  c record;
begin
  for c in
    select * from (values
      ('api_keys', 'api_keys_rate_limit_bounds',
       'rate_limit_per_min between 1 and 30'),
      ('api_keys', 'api_keys_daily_cap_bounds',
       'daily_cap between 1 and 100'),
      ('api_keys', 'api_keys_scopes_chat_only',
       'cardinality(scopes) >= 1 and scopes <@ array[''chat'']'),
      ('api_keys', 'api_keys_key_hash_format',
       'key_hash ~ ''^[0-9a-f]{64}$'''),
      ('api_keys', 'api_keys_name_length',
       'char_length(name) between 1 and 100'),
      ('ranking_arm_stats', 'ranking_arm_stats_counters_nonneg',
       'successes >= 0 and failures >= 0 and impressions >= 0 and taps >= 0'),
      ('ranking_arm_stats', 'ranking_arm_stats_keys_length',
       'char_length(surface) between 1 and 100 and char_length(arm_id) between 1 and 200'),
      ('mcp_tool_calls', 'mcp_tool_calls_duration_nonneg',
       'duration_ms >= 0'),
      ('usage_ledger', 'usage_ledger_counts_nonneg',
       'input_tokens >= 0 and output_tokens >= 0 and requests >= 0'),
      ('mcp_connections', 'mcp_connections_server_url_https',
       'server_url ~ ''^https://'''),
      ('mcp_connections', 'mcp_connections_server_id_length',
       'char_length(server_id) between 1 and 100'),
      ('assistants', 'assistants_origin_values',
       'origin in (''user'', ''generated'')'),
      ('assistants', 'assistants_name_length',
       'char_length(name) between 1 and 500'),
      ('assistants', 'assistants_instructions_length',
       'char_length(instructions) <= 100000'),
      ('profiles', 'profiles_provider_values',
       'provider is null or provider in (''email'', ''google'')'),
      ('profiles', 'profiles_inferred_interests_bound',
       'inferred_interests is null or cardinality(inferred_interests) <= 50'),
      ('profiles', 'profiles_personalisation_counts_object',
       'personalisation_counts is null or jsonb_typeof(personalisation_counts) = ''object'''),
      ('conversations', 'conversations_title_length',
       'char_length(title) <= 2000'),
      ('projects', 'projects_name_length',
       'char_length(name) between 1 and 500'),
      ('memories', 'memories_fact_length',
       'char_length(fact) between 1 and 10000'),
      ('messages', 'messages_mode_length',
       'char_length(mode) <= 50'),
      ('shares', 'shares_token_length',
       'char_length(token) >= 32'),
      ('telegram_link_codes', 'telegram_link_codes_code_length',
       'char_length(code) between 6 and 32'),
      ('dismissed_generated_assistants', 'dismissed_name_length',
       'char_length(name) between 1 and 500')
    ) as t(tbl, name, expr)
  loop
    if not exists (
      select 1 from pg_constraint
      where conname = c.name
        and conrelid = ('public.' || c.tbl)::regclass
    ) then
      -- NOT VALID: enforced on every new/updated row immediately,
      -- without failing this file on a pre-existing odd row. A later
      -- VALIDATE CONSTRAINT can prove the backlog once inspected.
      execute format(
        'alter table public.%I add constraint %I check (%s) not valid',
        c.tbl, c.name, c.expr
      );
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- F-19
update public.messages set pinned = false where pinned is null;
alter table public.messages alter column pinned set default false;
alter table public.messages alter column pinned set not null;
update public.messages set follow_ups = '[]'::jsonb where follow_ups is null;
alter table public.messages alter column follow_ups set default '[]'::jsonb;
alter table public.messages alter column follow_ups set not null;

-- ---------------------------------------------------------------- F-17
drop index if exists public.idx_shares_token;
drop index if exists public.idx_api_keys_hash;
drop index if exists public.idx_user_api_keys_user;
drop index if exists public.idx_ranking_arm_stats_user_surface;
drop index if exists public.idx_dismissed_generated_assistants_user;
create index if not exists idx_messages_user_created
  on public.messages (user_id, created_at desc);
create index if not exists idx_share_comments_author
  on public.share_comments (author_user_id);
create index if not exists idx_memories_source_chat
  on public.memories (source_chat_id);

-- ---------------------------------------------------------------- F-20
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function public.touch_updated_at() from public;
revoke execute on function public.touch_updated_at() from anon;
revoke execute on function public.touch_updated_at() from authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'conversations', 'projects', 'assistants',
    'google_connections', 'memories', 'research_runs', 'spaces',
    'custom_assistants', 'user_api_keys', 'push_subscriptions',
    'usage_ledger', 'rag_documents', 'scheduled_tasks',
    'mcp_connections', 'ranking_arm_stats', 'usage_events'
  ]
  loop
    execute format('drop trigger if exists trg_touch_updated_at on public.%I', t);
    execute format(
      'create trigger trg_touch_updated_at before update on public.%I '
      'for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;
