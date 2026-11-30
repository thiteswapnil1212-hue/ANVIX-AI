-- ANVIX AI — migration 0015: notifications reconciliation (Web Push + Telegram)
--
-- Run after 0014. Idempotent — safe to re-run. Run in the Supabase SQL
-- Editor on the ANVIX project ONLY (ref blhmsgqggprlujkjkyke). NEVER run
-- against the SkillGrid project (ref afyprzeoadhsaojbqmgf).
--
-- WHY THIS FILE EXISTS (gaps G1 + G2, found 2026-11-30): the live tables
-- from 0006 / 0010 have the WRONG shape for the code, and re-running
-- supabase/notifications.sql cannot fix them — its CREATE TABLE IF NOT
-- EXISTS statements are no-ops against the existing tables. This file
-- reshapes the live tables to the shape the code actually uses.
--
--   push_subscriptions (code: app/api/push/subscribe/route.ts upserts
--     user_agent + updated_at with onConflict "user_id,endpoint";
--     lib/notify/web-push.ts selects endpoint, p256dh, auth):
--     0006 gave it an endpoint-only unique key and no user_agent /
--     updated_at columns. This file adds both columns, drops the
--     endpoint-only unique key, and adds UNIQUE (user_id, endpoint).
--
--   telegram_links (code: lib/notify/telegram.ts selects chat_id;
--     app/api/notifications/telegram/status/route.ts selects chat_id,
--     chat_username, linked_at; the webhook calls link/unlink RPCs):
--     0010 gave it telegram_chat_id (bigint), telegram_username and
--     is_active, and no chat_id at all. This file adds chat_id (text)
--     + chat_username, backfills them from telegram_chat_id /
--     telegram_username, drops the old columns, and drops is_active
--     only when the table is empty (0 users as of 2026-11-30, so the
--     drop is expected — if rows ever exist, is_active is kept).
--
--   telegram_link_codes has no competing definition — it is created
--   here exactly as notifications.sql defined it.
--
--   The link_telegram_account / unlink_telegram_account RPCs (from
--   notifications.sql) are created here too: their bodies reference
--   chat_id / chat_username, so they are only valid AFTER the reshape
--   above — never create them before it.
--
-- Every step below checks live state before it acts (column existence,
-- row counts, existing constraints), so the file is safe to run whether
-- the live tables have the 0006/0010 shapes or the notifications.sql
-- shapes. supabase/notifications.sql is DELETED by this lane — this
-- file replaces it. NOTE: five routes + lib/notify/auth.ts still say
-- "run supabase/notifications.sql" in their 503 hints (app code was
-- untouched by this lane); the follow-up lane re-points those hints
-- at this file.

-- ================================================== push_subscriptions (G1)
alter table public.push_subscriptions
  add column if not exists user_agent text,
  add column if not exists updated_at timestamptz not null default now();

-- Drop the endpoint-only unique key from 0006. The code upserts on the
-- (user_id, endpoint) pair, so the unique key must be the pair.
do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.push_subscriptions'::regclass
      and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (endpoint)'
  loop
    execute format(
      'alter table public.push_subscriptions drop constraint %I',
      r.conname
    );
  end loop;
end $$;

-- Add the pair unique key the upsert needs (only if no such key exists).
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.push_subscriptions'::regclass
      and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (user_id, endpoint)'
  ) then
    alter table public.push_subscriptions
      add constraint push_subscriptions_user_endpoint_unique
      unique (user_id, endpoint);
  end if;
end $$;

create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_subscriptions: own rows" on public.push_subscriptions;
create policy "push_subscriptions: own rows" on public.push_subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ======================================================= telegram_links (G2)
-- One Telegram chat per ANVIX user. chat_id is text (Telegram ids are
-- 64-bit; storing them as text avoids JS number-precision surprises).
-- A chat can belong to only one account: linking the same Telegram
-- account to a second ANVIX account moves the link (see the RPC below).
alter table public.telegram_links
  add column if not exists chat_id text,
  add column if not exists chat_username text;

-- Backfill from the 0010 columns (skipped when they are already gone).
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'telegram_links'
      and column_name = 'telegram_chat_id'
  ) then
    update public.telegram_links
    set chat_id = telegram_chat_id::text
    where chat_id is null;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'telegram_links'
      and column_name = 'telegram_username'
  ) then
    update public.telegram_links
    set chat_username = telegram_username
    where chat_username is null;
  end if;
end $$;

-- chat_id is NOT NULL in the code's shape — enforce it only when every
-- row already has a value (the backfill above covers every row when the
-- 0010 columns exist, since telegram_chat_id was NOT NULL there).
do $$
begin
  if not exists (
    select 1 from public.telegram_links where chat_id is null
  ) then
    alter table public.telegram_links alter column chat_id set not null;
  end if;
end $$;

-- chat_id is unique: one Telegram account links to one ANVIX account.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.telegram_links'::regclass
      and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (chat_id)'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_chat_id_unique unique (chat_id);
  end if;
end $$;

alter table public.telegram_links drop column if exists telegram_chat_id;
alter table public.telegram_links drop column if exists telegram_username;

-- is_active is unused by the code. Drop it only on an empty table; if
-- rows ever exist, keep the column rather than guessing about live data.
do $$
begin
  if (select count(*) from public.telegram_links) = 0 then
    alter table public.telegram_links drop column if exists is_active;
  end if;
end $$;

alter table public.telegram_links enable row level security;

drop policy if exists "telegram_links: own row" on public.telegram_links;
create policy "telegram_links: own row" on public.telegram_links
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ================================================== telegram_link_codes
-- Short-lived codes the user types (or taps) into the bot to link their
-- Telegram account. Codes are single-use and expire after 10 minutes.
create table if not exists public.telegram_link_codes (
  code text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_telegram_link_codes_user
  on public.telegram_link_codes (user_id);

alter table public.telegram_link_codes enable row level security;

drop policy if exists "telegram_link_codes: own rows" on public.telegram_link_codes;
create policy "telegram_link_codes: own rows" on public.telegram_link_codes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ------------------------------------------- link_telegram_account() (RPC)
-- The Telegram webhook has no user token, so it cannot write these tables
-- under RLS. This SECURITY DEFINER function is the one privileged path:
-- it consumes a valid, unused, unexpired code and links the chat. It
-- never returns anything about other users, and an invalid code returns
-- NULL instead of an error (so the webhook cannot probe for valid codes).
create or replace function public.link_telegram_account(
  p_code text,
  p_chat_id text,
  p_chat_username text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  select user_id into v_user_id
  from public.telegram_link_codes
  where code = p_code
    and used_at is null
    and expires_at > now();

  if v_user_id is null then
    return null;
  end if;

  update public.telegram_link_codes
  set used_at = now()
  where code = p_code;

  -- One Telegram account links to one ANVIX account: move the link if
  -- this chat was linked to someone else before.
  delete from public.telegram_links where chat_id = p_chat_id;

  insert into public.telegram_links (user_id, chat_id, chat_username)
  values (v_user_id, p_chat_id, p_chat_username)
  on conflict (user_id) do update set
    chat_id = excluded.chat_id,
    chat_username = excluded.chat_username,
    linked_at = now();

  return v_user_id;
end;
$$;

grant execute on function public.link_telegram_account(text, text, text)
  to anon, authenticated;

-- The bot-side /unlink command has no user token either, so it gets the
-- same privileged path: delete the link for this chat id, nothing else.
create or replace function public.unlink_telegram_account(p_chat_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.telegram_links where chat_id = p_chat_id;
end;
$$;

grant execute on function public.unlink_telegram_account(text)
  to anon, authenticated;
