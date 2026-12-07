import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0027 (generated assistants, unique
// name + dismissal id, 2026-12-06, audit A6 items 37 + 39 + 40):
// concurrent inference runs could store the same generated
// assistant twice (check-then-store, no lock, no unique index),
// and a dismissal keyed only by the name at delete time did not
// survive a rename — rename then delete, and the model re-proposed
// the original name the next day. A dismissal also blocked its
// name forever, with no way back.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: one idempotent unique index, one idempotent
// column add, nothing destructive. The live proof (a raced run
// stores one row, a renamed-then-deleted assistant never returns,
// a 90-day-old dismissal stops blocking) is the user's own step
// after the SQL-editor apply — until then the code tolerates the
// missing index/column and dismissals stay name-keyed.

const migration = readFileSync(
  new URL(
    "./0027_generated_assistants_unique_name_dismissal_id.sql",
    import.meta.url
  ),
  "utf8"
);

test("unique-name migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("unique-name migration adds a unique (owner_id, name) index idempotently", () => {
  assert.match(
    migration,
    /create unique index if not exists idx_assistants_owner_name_unique\s+on public\.assistants \(owner_id, name\)/i
  );
});

test("unique-name migration adds the assistant_id column idempotently", () => {
  assert.match(
    migration,
    /alter table public\.dismissed_generated_assistants\s+add column if not exists assistant_id uuid/i
  );
});

test("unique-name migration indexes dismissal lookups by assistant id", () => {
  assert.match(
    migration,
    /create index if not exists idx_dismissed_generated_assistants_assistant_id\s+on public\.dismissed_generated_assistants \(user_id, assistant_id\)/i
  );
});

test("dismissal id carries no foreign key to the assistant row", () => {
  // A dismissal must survive the assistant's deletion — that is
  // its whole point — so the id is a plain key, not an FK.
  // (The account cascade on auth.users is the only reference.)
  assert.ok(
    !/references public\.assistants/i.test(migration),
    "dismissed rows must not reference assistants"
  );
  assert.ok(
    !/add constraint/i.test(migration),
    "no new constraint may tie a dismissal to a deleted row"
  );
});

test("unique-name migration changes nothing else", () => {
  assert.ok(!/drop table/i.test(migration), "never drops a table");
  assert.ok(!/drop column/i.test(migration), "never drops a column");
  assert.ok(!/drop index/i.test(migration), "never drops an index");
  assert.ok(!/delete from/i.test(migration), "never deletes rows");
  assert.ok(!/update public\./i.test(migration), "never rewrites rows");
  // Exactly one new index on assistants (the unique name index)
  // and one new column on the dismissed store; no new table.
  const creates = migration.match(/^create table if not exists/gim) ?? [];
  assert.equal(creates.length, 0);
  const uniqueIndexes =
    migration.match(/^create unique index if not exists/gim) ?? [];
  assert.equal(uniqueIndexes.length, 1);
});
