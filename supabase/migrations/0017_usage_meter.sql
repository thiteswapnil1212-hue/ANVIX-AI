-- ANVIX AI — migration 0017: usage meter (usage_events + increment_usage)
--
-- Run after 0016. Idempotent — safe to re-run. Run in the Supabase SQL
-- Editor on the ANVIX project ONLY (ref blhmsgqggprlujkjkyke). NEVER run
-- against the SkillGrid project (ref afyprzeoadhsaojbqmgf).
--
-- WHAT IT CREATES
--   1. public.usage_events — HOURLY aggregates, one row per caller +
--      scope + hour. Requests are counted in memory and flushed as an
--      increment to this row (see lib/usage/meter.ts). Individual
--      requests are never stored — no prompts, no IPs in clear beyond
--      the rate-limit caller key, no per-request rows.
--   2. public.increment_usage(...) — atomic upsert used by the flush.
--
-- This file is the usage-only successor of the old supabase/byok-usage.sql
-- (applied live 2026-11-30, then deleted by this lane). That file ALSO
-- carried a user_api_keys DDL that is STALE vs the canonical definition
-- in migration 0005 (different columns, different unique key, no column
-- REVOKE) — the DDL was a no-op live because the table already existed,
-- but keeping it would mislead the next reader. BYOK keys live in 0005
-- only; this file deliberately does NOT recreate them.
--
-- IF THIS FILE HAS NOT BEEN RUN YET, the app still works: the /api/usage
-- route answers "unavailable" with an empty meter list instead of a
-- wrong zero, and the in-memory rate limiter keeps counting. Run the SQL
-- to switch the durable quota meter on.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------- usage aggregates
-- caller_key is the rate-limit caller identity, e.g. "user:<uuid>" or
-- "ip:<address>" (see lib/usage/meter.ts). One row per caller + scope +
-- hour; request_count is incremented, never one row per request.
create table if not exists public.usage_events (
  caller_key text not null,
  scope text not null
    check (scope in ('chat', 'build', 'agent', 'generate')),
  hour_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (caller_key, scope, hour_start)
);

create index if not exists idx_usage_events_caller_hour
  on public.usage_events (caller_key, hour_start desc);

-- ------------------------------------------------------- row-level security
alter table public.usage_events enable row level security;

-- Usage rows are readable by their own caller only. Signed-in users see
-- rows keyed "user:<their id>"; guest rows ("ip:...") are not readable
-- through the anon key — the server reads them with its own client and
-- the /api/usage route only ever returns the caller's own aggregate.
drop policy if exists "usage_events: own rows" on public.usage_events;
create policy "usage_events: own rows" on public.usage_events
  for select using (caller_key = 'user:' || auth.uid()::text);

-- ------------------------------------------------- atomic hourly increment
create or replace function public.increment_usage(
  p_caller_key text,
  p_scope text,
  p_hour_start timestamptz,
  p_count integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.usage_events
    (caller_key, scope, hour_start, request_count, updated_at)
  values (p_caller_key, p_scope, p_hour_start, p_count, now())
  on conflict (caller_key, scope, hour_start)
  do update set
    request_count = public.usage_events.request_count + excluded.request_count,
    updated_at = now();
end;
$$;
