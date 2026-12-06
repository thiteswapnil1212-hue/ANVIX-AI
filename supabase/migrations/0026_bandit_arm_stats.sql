-- ANVIX AI — migration 0026: RL ranking arm stats (bandit ledger)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE TABLE IF NOT EXISTS, CREATE
-- INDEX IF NOT EXISTS, DROP POLICY IF EXISTS + CREATE POLICY).
-- Deploy order: file lands in the repo first, live apply second
-- (dashboard step), code that reads the table last. The code
-- tolerates the table being absent (reads fall back to the local
-- store / rule ranking), so a deploy before the live apply cannot
-- break chat. Until the live apply, the bandit stays log-only.
--
-- WHY A TABLE (not a profiles jsonb column): arm stats need atomic
-- per-event upserts (one row per arm, upsert on conflict) and must
-- stay queryable for evaluation (sum impressions/taps per surface).
-- The profile row's personalisation_counts jsonb (migration 0022)
-- is a mirror of the local store, not an event ledger — stuffing
-- per-arm Beta stats into it would bloat the row on every render.
-- Rows are bounded: users × surfaces × arms (18 static + the
-- user's own templates). No raw event log: aggregates only, so
-- storage stays flat and no per-tap row is ever written.
--
-- WHY IT EXISTS (RL ranking plan 2026-12-06, phase P1)
--   The home-chip ranking is hand-tuned today (usage count
--   saturating at 10 taps, 7-day recency). A per-user Thompson-
--   sampling bandit learns which of the 18 templates to show
--   first from that user's own taps, dismissals and ignores.
--   P1 is log-only: the table is written here and the local
--   ledger records events, but no ranking reads the table until
--   P2. `successes` / `failures` are decayed sums (τ = 14 days,
--   applied at write time by the app); `impressions` / `taps`
--   stay raw integers because evaluation needs true denominators.

create table if not exists public.ranking_arm_stats (
  user_id uuid not null references auth.users (id) on delete cascade,
  surface text not null,              -- 'home-chips' (v1); 'template-picker' later
  arm_id text not null,               -- template id, e.g. 'dsa-practice' or 'user:<id>'
  successes double precision not null default 0,  -- decayed, fractional (follow-through = +1.0 extra)
  failures double precision not null default 0,   -- decayed, fractional (ignore = +0.1)
  impressions integer not null default 0,         -- raw shown count (evaluation denominator)
  taps integer not null default 0,                -- raw tap count (evaluation numerator)
  last_event_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, surface, arm_id)
);

alter table public.ranking_arm_stats enable row level security;

drop policy if exists "ranking_arm_stats: own rows" on public.ranking_arm_stats;
create policy "ranking_arm_stats: own rows" on public.ranking_arm_stats
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists idx_ranking_arm_stats_user_surface
  on public.ranking_arm_stats (user_id, surface);
