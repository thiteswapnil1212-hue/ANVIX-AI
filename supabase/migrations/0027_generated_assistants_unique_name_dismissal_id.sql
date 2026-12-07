-- ANVIX AI — migration 0027: generated assistants, unique name + dismissal id
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE UNIQUE INDEX IF NOT EXISTS,
-- ADD COLUMN IF NOT EXISTS, CREATE INDEX IF NOT EXISTS).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code that writes the new column last. The
-- code tolerates the index/column being absent (a duplicate insert
-- is retried by no one — the pre-apply code path is unchanged — and
-- dismissals retry without the assistant_id column), so a deploy
-- before the live apply cannot break chat. Until the live apply,
-- concurrent inference runs can still store a duplicate name, and
-- dismissals are still keyed by name only — expected, not a bug.
--
-- WHY IT EXISTS (audit A6, items 37 + 39 + 40, 2026-12-06)
--   Item 37: two inference runs racing each other can both pass the
--   by-name dedupe and store the same generated assistant twice —
--   the check-then-store in lib/personalisation-inference.ts has no
--   lock, and `assistants` has no unique (owner_id, name). The
--   index below is the backstop; the route also swallows a 23505
--   unique-violation per row, so a lost race never fails the run.
--   NOTE: the index is on the name as stored (case-sensitive).
--   Case-insensitive dedupe stays the app's job — the inference
--   core normalises names before storing — because a lower(name)
--   index would fail to create on any pre-existing case-variant
--   rows. If this script reports a duplicate-key error on EXISTING
--   rows, rename the older duplicate assistant first and re-run;
--   the script is safe to re-run.
--   Items 39 + 40: a dismissal keyed only by the name at delete
--   time does not survive a rename — rename "Tomato Gardener" to
--   "My Tomatoes", delete it, and the model re-proposes "Tomato
--   Gardener" the next day, because only "my tomatoes" was
--   blocked. The new assistant_id column ties a dismissal to the
--   stable assistant row: the page records the pre-rename name at
--   rename time and the current name at delete time, both under
--   the same id, so un-dismissing by id clears both. The name
--   column stays — pre-migration rows have names only, and they
--   keep blocking by name exactly as before.
--   Item 40 (expiry): a dismissal blocked its name FOREVER, with
--   no way back. There is no new expiry column — dismissed_at
--   (0024) is the clock, and the app treats a dismissal older
--   than 90 days as expired (ignored by the never-re-propose
--   check, hidden from the un-dismiss list). Expired rows are
--   left in place, never deleted by the app.
--
-- No FK from dismissed_generated_assistants to assistants: a
-- dismissal must survive the assistant's deletion (that is its
-- whole point) — the assistant row is already gone at dismiss
-- time, so the id is a plain key, not a reference; only the
-- account cascade on auth.users remains. No RLS change: the table
-- already has the "own rows" policy.
--
-- No data is rewritten or deleted by this migration. Never roll
-- it back by dropping the index or the column (data loss) — roll
-- back the code only; the index and column stay, unused, until a
-- later deploy.

create unique index if not exists idx_assistants_owner_name_unique
  on public.assistants (owner_id, name);

alter table public.dismissed_generated_assistants
  add column if not exists assistant_id uuid;

create index if not exists idx_dismissed_generated_assistants_assistant_id
  on public.dismissed_generated_assistants (user_id, assistant_id);
