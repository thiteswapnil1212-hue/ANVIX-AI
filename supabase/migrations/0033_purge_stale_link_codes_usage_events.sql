-- ANVIX AI — migration 0033: purge stale Telegram link codes and
-- old usage_events rows (B-P2-6)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (plain DELETEs; a second run deletes
-- nothing).
--
-- ONE-SHOT PURGE ONLY — read this before assuming the problem is
-- closed. This migration deletes the stale rows that exist at
-- apply time. It does NOT install a recurring cleanup: there is no
-- pg_cron job and no scheduled task in this repo that re-runs
-- these deletes, so new expired codes and new usage_events rows
-- will accumulate again after the apply. What still needs
-- scheduling (the user's call, not code in this lane): either a
-- pg_cron job on the project running these two DELETEs daily, or
-- a scheduled task through the app's own task runner
-- (POST /api/tasks/run) that runs them. Until one of those
-- exists, re-apply this file (or re-run the two DELETEs) whenever
-- the tables are next inspected. Do NOT claim a recurring cleanup
-- exists on the strength of this file alone.
--
-- WHY IT EXISTS (audit B-P2-6, 2026-12-07)
--   `telegram_link_codes` (0015) has 10-minute expiry and
--   single-use marking, but no delete, no expiry job, and no code
--   path deletes old rows — every minted code stays forever.
--   `usage_events` (0017) is append-only hourly aggregates with
--   no retention; the meter only ever reads today
--   (lib/usage/meter.ts), so all history is dead weight. No
--   cron/scheduled cleanup exists in the repo for either table.
--
-- WHAT IT DOES
--   - Deletes link codes that expired more than a day ago
--     (expires_at < now() - interval '1 day'). The 1-day grace
--     keeps the most recent expiries around for debugging; a
--     code is unusable the moment it expires, so nothing live is
--     touched.
--   - Deletes link codes already consumed (used_at IS NOT NULL).
--     A used code can never be consumed again (migration 0032
--     claims a code only when used_at IS NULL, atomically), so
--     these rows are provably dead the moment they are marked.
--   - Deletes usage_events rows older than 90 days
--     (hour_start < now() - interval '90 days'). The meter reads
--     today only, so 90 days is generous.
--   - Nothing else: no table, column, policy, or function is
--     created, altered, or dropped here.

-- Expired codes (past the 1-day grace) and consumed codes
-- (provably dead the moment they are marked used).
delete from public.telegram_link_codes
where expires_at < now() - interval '1 day'
   or used_at is not null;

-- Hourly usage aggregates older than 90 days; the meter reads
-- today only.
delete from public.usage_events
where hour_start < now() - interval '90 days';
