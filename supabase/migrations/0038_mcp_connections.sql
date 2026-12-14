-- ANVIX AI — migration 0038: MCP connections + tool-call audit (MCP Phase 1, 2026-12-14)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE TABLE IF NOT EXISTS, DROP POLICY
-- IF EXISTS before CREATE POLICY).
-- Deploy order: code tolerates these tables being absent (status
-- still reports the GitHub OAuth-cookie connection honestly; PAT
-- save / enable-toggle / audit answer "not set up yet" instead of
-- faking success), so the app can deploy before this runs — but the
-- PAT fallback and the audit log only work after it.
--
-- mcp_connections: one row per user per MCP server. The encrypted
-- token columns hold a user-pasted PAT (GitHub Phase 1) encrypted
-- with lib/byok/crypto.ts format ONLY (AES-256-GCM, envelope
-- base64(iv||tag||ciphertext), key = SHA-256(BYOK_ENCRYPTION_KEY)).
-- NEVER lib/crypto/user-keys.ts — that is a different, incompatible
-- envelope sharing the same env var (G-08); mixing formats would
-- make stored tokens undecryptable. A row with NULL token columns is
-- an enable/disable record for the OAuth-cookie path (the GitHub
-- OAuth token itself stays in its cookie in Phase 1, never copied
-- here).
--
-- mcp_tool_calls: audit log — tool name, outcome and duration ONLY.
-- Arguments and results are never stored (privacy + size). Retention
-- piggybacks the existing purge decision (90 days suggested; the
-- schedule is a separate step, not this migration).
--
-- Account deletion cascades via the FKs below. RLS: own-row policies
-- with WITH CHECK on both tables (F9 hardening shape, same as
-- google_connections).

create table if not exists public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  server_id text not null,
  server_url text not null,
  encrypted_access_token text,
  encrypted_refresh_token text,
  access_token_expires_at timestamptz,
  scope text,
  enabled boolean not null default true,
  tools_cache jsonb,
  tools_cached_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, server_id)
);

create table if not exists public.mcp_tool_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  server_id text not null,
  tool_name text not null,
  classification text not null default 'read'
    check (classification in ('read', 'write')),
  approved_by text not null default 'auto'
    check (approved_by in ('auto', 'user', 'rejected')),
  outcome text not null
    check (outcome in ('success', 'error')),
  duration_ms integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_mcp_tool_calls_user_created
  on public.mcp_tool_calls (user_id, created_at desc);

alter table public.mcp_connections enable row level security;
alter table public.mcp_tool_calls enable row level security;

drop policy if exists "mcp_connections: own rows" on public.mcp_connections;
create policy "mcp_connections: own rows" on public.mcp_connections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "mcp_tool_calls: own rows" on public.mcp_tool_calls;
create policy "mcp_tool_calls: own rows" on public.mcp_tool_calls
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
