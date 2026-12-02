import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0020 (Wave 1 feature 3, message pins).
//
// There is no live database in this environment, so these tests pin
// the SQL itself: one idempotent column add, nothing destructive,
// no RLS change. The live proof (a pin surviving reload) is the
// user's own step after the SQL-editor apply — see the features
// Wave 1 plan §3.

const migration = readFileSync(
  new URL("./0020_message_pins.sql", import.meta.url),
  "utf8"
);

test("pins migration adds the pinned column idempotently", () => {
  assert.match(
    migration,
    /alter table public\.messages\s+add column if not exists pinned boolean default false/i
  );
});

test("pins migration changes nothing else", () => {
  assert.ok(!/drop column/i.test(migration), "never drops a column");
  assert.ok(!/delete from/i.test(migration), "never deletes rows");
  assert.ok(!/update public\.messages/i.test(migration), "never rewrites rows");
  assert.ok(!/create policy/i.test(migration), "no RLS change");
});
