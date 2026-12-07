-- ANVIX AI — migration 0029: drop the dead share_links system (B-P1-1)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (DROP ... IF EXISTS throughout; the
-- shape repair below only runs when the dead 0007 columns exist).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step). No app code changes ride with it — no live code
-- references share_links, get_shared_resource, or
-- get_share_comments (verified by grep at build time), so a deploy
-- before or after the live apply cannot break share comments.
--
-- WHY IT EXISTS (audit B-P1-1, 2026-12-07)
--   Migration 0007 defined `share_comments` as
--   (share_link_id, author_id, body) plus a `share_links` table,
--   while 0001/0014 define it as (share_id, author_user_id,
--   author_name, body) plus a `shares` table — and the live code
--   (lib/share/store.ts, lib/share/owner.ts) uses ONLY the
--   0001/0014 shape. CREATE TABLE IF NOT EXISTS means whichever
--   migration ran first won the table shape, and the loser's
--   CREATE POLICY then failed — the migration set cannot apply
--   cleanly in either order. The canonical system is `shares`
--   (the live one); the 0007 system is dead and is dropped here.
--   This also closes B-P2-5: the dead get_shared_resource() RPC
--   returned whole-row JSON including the owner's user_id, flatly
--   contradicting its own "never exposes user_id" comment.
--
-- WHAT IT DOES, BY LIVE STATE (checked before acting)
--   - Always: drops get_shared_resource(text) and
--     get_share_comments(text), and the three 0007 share_comments
--     policies (no-ops when they never landed).
--   - Live share_comments is the canonical 0001/0014 shape
--     (expected — the live code works against it): just drops the
--     share_links table. Nothing references it in this state.
--   - Live share_comments is the dead 0007 shape (share_link_id
--     exists): drops that table — no code reads it, and its rows
--     belong to share_links links that are being dropped — then
--     recreates share_comments in the exact canonical 0001/0014
--     shape (columns, check, index, RLS, owner-reads/deletes
--     policies) before dropping share_links. A plain
--     DROP TABLE share_links would either fail on the FK or, with
--     CASCADE, silently delete the comments table without
--     recreating it — both are worse.
--
-- RESIDUAL (recorded, not fixed here): this file cannot repair a
-- from-scratch apply. On a fresh database, 0007's policies still
-- error mid-file (they reference share_link_id, which the 0001
-- shape does not have), so the historical chain 0001–0026 does not
-- apply cleanly from scratch even after this migration lands.
-- Only editing 0007 in place or skipping it for fresh projects
-- would fix that, and both are out of scope for this lane — the
-- live project already ran the chain, so the live apply is the
-- repair that matters. A fresh-project chain repair is a separate
-- decision for the user.
--
-- 0007 itself is NEVER edited in place, and is NOT re-run as-is.

-- The dead RPCs first: no live caller, and get_shared_resource
-- leaked the owner's user_id (B-P2-5).
drop function if exists public.get_shared_resource(text);
drop function if exists public.get_share_comments(text);

-- The 0007 policies can only exist on a 0007-shaped table; these
-- are no-ops on the canonical shape.
drop policy if exists "share_comments: read own + active links" on public.share_comments;
drop policy if exists "share_comments: insert own on active links" on public.share_comments;
drop policy if exists "share_comments: delete own" on public.share_comments;

-- Repair the comments table ONLY if it still has the dead 0007
-- shape, then drop the dead links table in both states.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'share_comments'
      and column_name = 'share_link_id'
  ) then
    drop table public.share_comments;
    create table public.share_comments (
      id uuid primary key default gen_random_uuid(),
      share_id uuid not null references public.shares (id) on delete cascade,
      author_user_id uuid references auth.users (id) on delete set null,
      author_name text not null default 'Guest',
      body text not null check (char_length(body) between 1 and 2000),
      created_at timestamptz not null default now()
    );
    create index if not exists idx_share_comments_share_created
      on public.share_comments (share_id, created_at asc);
    alter table public.share_comments enable row level security;
    drop policy if exists "share_comments: share owner reads" on public.share_comments;
    create policy "share_comments: share owner reads" on public.share_comments
      for select using (
        exists (
          select 1 from public.shares
          where shares.id = share_comments.share_id
            and shares.owner_id = auth.uid()
        )
      );
    drop policy if exists "share_comments: share owner deletes" on public.share_comments;
    create policy "share_comments: share owner deletes" on public.share_comments
      for delete using (
        exists (
          select 1 from public.shares
          where shares.id = share_comments.share_id
            and shares.owner_id = auth.uid()
        )
      );
  end if;
end $$;

drop table if exists public.share_links;
