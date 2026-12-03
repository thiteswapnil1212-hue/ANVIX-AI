import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0022 (personalisation lane P1/P3:
// Instagram-style implicit personalisation, design v2 + P3 counts).
//
// There is no live database in this environment, so these tests pin
// the SQL itself: three idempotent ADD COLUMNs on `profiles`, nothing
// destructive, and — the v2 decision — NO user-set `interests`
// column (the app never asks for interests, so nothing user-set
// needs storing). The live proof (inferred labels surviving reload)
// is the user's own step after the SQL-editor apply — until then
// the code tolerates the missing columns and shows the general set.

const migration = readFileSync(
  new URL("./0022_personalisation.sql", import.meta.url),
  "utf8"
);

test("personalisation migration adds inferred_interests idempotently", () => {
  assert.match(
    migration,
    /alter table public\.profiles\s+add column if not exists inferred_interests text\[\]/i
  );
});

test("personalisation migration adds interests_updated_at idempotently", () => {
  assert.match(
    migration,
    /alter table public\.profiles\s+add column if not exists interests_updated_at timestamptz/i
  );
});

test("personalisation migration adds personalisation_counts idempotently (P3)", () => {
  // P3 decision (2026-12-03): the approved plan stores labels +
  // usage counts on the profile row. Counts mirror the local
  // signal store's durable inputs only ({ templateTaps, topicHits }).
  assert.match(
    migration,
    /alter table public\.profiles\s+add column if not exists personalisation_counts jsonb/i
  );
});

test("personalisation migration adds exactly three columns", () => {
  // Count statement lines only — the header prose also mentions
  // "ADD COLUMN IF NOT EXISTS", so anchor to the statement start.
  const adds = migration.match(/^  add column if not exists/gim) ?? [];
  assert.equal(adds.length, 3);
});

test("personalisation migration has no user-set interests column (v2)", () => {
  // A bare `interests` column would be user-typed input — v2 dropped
  // it. ("inferred_interests" does not match: the underscore before
  // "interests" is a word character, so \b does not fire there.)
  assert.ok(
    !/add column if not exists interests text\[\]/i.test(migration),
    "v2 stores inferred labels only, never user-typed interests"
  );
});

test("personalisation migration changes nothing else", () => {
  assert.ok(!/drop table/i.test(migration), "never drops a table");
  assert.ok(!/drop column/i.test(migration), "never drops a column");
  assert.ok(!/delete from/i.test(migration), "never deletes rows");
  assert.ok(!/update public\./i.test(migration), "never rewrites rows");
  assert.ok(!/create table/i.test(migration), "adds columns only");
});
