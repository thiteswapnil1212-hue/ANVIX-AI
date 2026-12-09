import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0036 (I3, per-message follow-up chips).
//
// There is no live database in this environment, so these tests pin
// the SQL itself: one idempotent column add, nothing destructive,
// no RLS change. The live proof (chips surviving reload) is the
// user's own step after the SQL-editor apply — see the I3 design
// §10 (apply 0036 only after the code deploy).

const migration = readFileSync(
  new URL("./0036_message_follow_ups.sql", import.meta.url),
  "utf8"
);

test("follow-ups migration adds the follow_ups column idempotently", () => {
  assert.match(
    migration,
    /alter table public\.messages\s+add column if not exists follow_ups jsonb default '\[\]'::jsonb/i
  );
});

test("follow-ups migration targets the ANVIX project only", () => {
  assert.ok(
    migration.includes("blhmsgqggprlujkjkyke"),
    "the migration must name the ANVIX project ref"
  );
  assert.ok(
    migration.includes("afyprzeoadhsaojbqmgf"),
    "the migration must warn against the SkillGrid project ref"
  );
});

test("follow-ups migration changes nothing else", () => {
  assert.ok(!/drop column/i.test(migration), "never drops a column");
  assert.ok(!/delete from/i.test(migration), "never deletes rows");
  assert.ok(!/update public\.messages/i.test(migration), "never rewrites rows");
  assert.ok(!/create policy/i.test(migration), "no RLS change");
  assert.ok(!/check\s*\(/i.test(migration), "shape is capped in code, not SQL");
});
