import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0033 (B-P2-6, 2026-12-07):
// expired/used Telegram link codes and usage_events rows had no
// retention at all — every minted code and every hourly aggregate
// stayed forever.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: the two DELETEs with their retention windows, and
// nothing else touched. The live proof (old codes / old usage rows
// gone after the SQL-editor apply) is the user's own step.
//
// HONEST SCOPE: this migration is a ONE-SHOT purge of the rows
// that exist at apply time. It installs no recurring cleanup —
// no pg_cron job, no scheduled task — so rows will accumulate
// again until one is scheduled (the migration header says so).
// These tests pin that the file does not pretend otherwise: no
// pg_cron schedule and no task-runner wiring may appear here.

const migration = readFileSync(
  new URL("./0033_purge_stale_link_codes_usage_events.sql", import.meta.url),
  "utf8"
);

test("retention migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("retention migration purges expired link codes past a 1-day grace", () => {
  assert.match(
    migration,
    /delete from public\.telegram_link_codes\s+where expires_at < now\(\) - interval '1 day'/i
  );
});

test("retention migration purges already-used link codes", () => {
  // A used code can never be consumed again (0032 claims a code
  // only when used_at IS NULL, atomically), so it is dead the
  // moment it is marked.
  assert.match(migration, /or used_at is not null/i);
});

test("retention migration keeps 90 days of usage_events", () => {
  assert.match(
    migration,
    /delete from public\.usage_events\s+where hour_start < now\(\) - interval '90 days'/i
  );
});

test("retention migration is a one-shot purge, not a recurring cleanup", () => {
  // The header must say plainly that no recurring cleanup is
  // installed and what still needs scheduling.
  assert.match(migration, /ONE-SHOT PURGE ONLY/);
  assert.match(migration, /does NOT install a recurring cleanup/i);
  assert.match(migration, /pg_cron/);
  // And the file itself must not contain a cron schedule or a
  // task-runner hook — a one-shot file must not pretend to recur.
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(
    !/cron\.schedule/i.test(sqlOnly),
    "no pg_cron schedule may be hidden in the SQL"
  );
  assert.ok(
    !/create (or replace )?(function|trigger)/i.test(sqlOnly),
    "no function or trigger may be created here"
  );
});

test("retention migration changes nothing else", () => {
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(!/drop table/i.test(sqlOnly), "never drops a table");
  assert.ok(!/drop function/i.test(sqlOnly), "never drops a function");
  assert.ok(!/alter table/i.test(sqlOnly), "never alters a table");
  assert.ok(!/update public\./i.test(sqlOnly), "never rewrites rows");
  assert.ok(!/insert into/i.test(sqlOnly), "never inserts rows");
  assert.ok(!/revoke execute/i.test(sqlOnly), "no grant changes here");
  assert.ok(!/grant execute/i.test(sqlOnly), "no grant changes here");
  // Exactly two DELETEs: one per table.
  const deletes = sqlOnly.match(/^\s*delete from/gim) ?? [];
  assert.equal(deletes.length, 2);
});
