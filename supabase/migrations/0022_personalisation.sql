-- ANVIX AI — migration 0022: personalisation (inferred interests)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (ADD COLUMN IF NOT EXISTS everywhere).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code that reads the new columns last. The code
-- tolerates the columns being absent (fetchProfile retries without
-- them on a missing-column error; upsertProfile retries with the
-- base row), so a deploy before the live apply cannot break chat.
-- Until the live apply, all three columns read as null and the app
-- shows the general neutral set — expected, not a bug.
--
-- WHY IT EXISTS (personalisation lane P1, 2026-12-03, design v2)
--   Instagram-style implicit personalisation: the app NEVER asks the
--   user for interests — no questions, no forms, no onboarding.
--   Interests are INFERRED from behaviour (recent chats + tap
--   behaviour) into open-vocabulary free-text labels, via the app's
--   existing model (occasional, cached) with a deterministic
--   frequency fallback. The in-chat Personalise control is only a
--   transparency control ("why am I seeing this") + clear — never a
--   form to type interests. New users with no behaviour yet get the
--   general neutral set.
--
-- WHAT IT ADDS (three columns — v2 drops v1's planned user-set
--   `interests` column: nothing is typed in by the user, so nothing
--   user-set needs storing; P3 adds the counts column, decided
--   2026-12-03: the approved plan stores labels + usage counts on
--   the profile row, and the counts are the durable mirror of the
--   local signal store)
--   1. profiles.inferred_interests text[] — model-inferred labels,
--      open vocabulary, nullable, default NULL.
--   2. profiles.interests_updated_at timestamptz — last inference
--      run (drives the once-per-day gate).
--   3. profiles.personalisation_counts jsonb — usage counts that
--      feed ranking, mirroring the local signal store's durable
--      inputs only: `{ templateTaps, topicHits }`, each entry
--      `{ count, lastAt }`. Rotation memory (lastShownIds) and
--      dismissals stay local-only in v1: rotation is per-device
--      session behaviour, dismissals are local corrections.
--
-- No RLS change: the new columns live on profiles, which already
-- has the "own rows" policy. Never roll this migration back by
-- dropping columns (data loss) — roll back the code only; the
-- columns stay, unused, until a later deploy.

alter table public.profiles
  add column if not exists inferred_interests text[];

alter table public.profiles
  add column if not exists interests_updated_at timestamptz;

alter table public.profiles
  add column if not exists personalisation_counts jsonb;
