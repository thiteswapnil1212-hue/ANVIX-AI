import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0026 (RL ranking arm stats, 2026-12-06):
// the home-chip ranking is hand-tuned today, and the P1 bandit
// records per-user, per-arm evidence in `ranking_arm_stats` — one
// row per (user, surface, arm), decayed successes/failures plus
// raw impressions/taps for evaluation. P1 is log-only: the table
// is written here and the local ledger records events, but no
// ranking reads the table until P2.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: the table, the composite primary key, the RLS
// own-rows policy, the user+ surface index, and the idempotent
// style (safe to re-run). The live proof (the table exists and the
// policy admits only the owner's rows) is the user's own step after
// the SQL-editor apply — until then the bandit stays log-only.

const migration = readFileSync(
  new URL("./0026_bandit_arm_stats.sql", import.meta.url),
  "utf8"
);

test("bandit migration creates the ranking_arm_stats table", () => {
  assert.match(
    migration,
    /create table if not exists public\.ranking_arm_stats \(/i
  );
  assert.match(migration, /user_id uuid not null references auth\.users \(id\)/i);
  assert.match(migration, /surface text not null/i);
  assert.match(migration, /arm_id text not null/i);
  assert.match(
    migration,
    /successes double precision not null default 0/i
  );
  assert.match(
    migration,
    /failures double precision not null default 0/i
  );
  assert.match(migration, /impressions integer not null default 0/i);
  assert.match(migration, /taps integer not null default 0/i);
  assert.match(migration, /primary key \(user_id, surface, arm_id\)/i);
});

test("bandit migration deletes the account's rows with the account", () => {
  assert.match(migration, /on delete cascade/i);
});

test("bandit migration enables RLS with an own-rows policy", () => {
  assert.match(
    migration,
    /alter table public\.ranking_arm_stats enable row level security/i
  );
  assert.match(
    migration,
    /drop policy if exists "ranking_arm_stats: own rows" on public\.ranking_arm_stats/i
  );
  assert.match(
    migration,
    /create policy "ranking_arm_stats: own rows" on public\.ranking_arm_stats/i
  );
  assert.match(migration, /for all using \(auth\.uid\(\) = user_id\)/i);
  assert.match(
    migration,
    /with check \(auth\.uid\(\) = user_id\)/i
  );
});

test("bandit migration indexes user + surface for evaluation reads", () => {
  assert.match(
    migration,
    /create index if not exists idx_ranking_arm_stats_user_surface\s+on public\.ranking_arm_stats \(user_id, surface\)/i
  );
});
