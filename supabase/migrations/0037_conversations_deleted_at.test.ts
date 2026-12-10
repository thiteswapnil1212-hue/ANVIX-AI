import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0037 (reliability 2026-12-10 — soft
// delete for conversations).
//
// There is no live database in this environment, so these tests pin
// the SQL itself: one idempotent column add + one partial index,
// nothing destructive, no RLS change. The live proof (delete a chat,
// confirm it stays out of the sidebar but its row survives) is the
// user's own step after the SQL-editor apply — the code tolerates
// the column being absent until then (list retries without it,
// soft delete falls back to the hard delete).

const migration = readFileSync(
  new URL("./0037_conversations_deleted_at.sql", import.meta.url),
  "utf8"
);

test("soft-delete migration adds the deleted_at column idempotently", () => {
  assert.match(
    migration,
    /alter table public\.conversations\s+add column if not exists deleted_at timestamptz/i
  );
});

test("soft-delete migration adds a partial index over live rows", () => {
  assert.match(
    migration,
    /create index if not exists idx_conversations_user_deleted\s+on public\.conversations \(user_id, updated_at desc\)\s+where deleted_at is null/i
  );
});

test("soft-delete migration targets the ANVIX project only", () => {
  assert.ok(
    migration.includes("blhmsgqggprlujkjkyke"),
    "the migration must name the ANVIX project ref"
  );
  assert.ok(
    migration.includes("afyprzeoadhsaojbqmgf"),
    "the migration must warn against the SkillGrid project ref"
  );
});

test("soft-delete migration changes nothing else", () => {
  assert.ok(!/drop column/i.test(migration), "never drops a column");
  assert.ok(!/drop table/i.test(migration), "never drops a table");
  // The purge SQL appears only inside the header comment — strip
  // comment lines and assert no live DELETE statement remains.
  const codeOnly = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.ok(
    !/delete from/i.test(codeOnly),
    "no live DELETE statement — the purge needs its own scheduled step"
  );
  assert.ok(!/create policy/i.test(migration), "no RLS change");
  assert.ok(
    migration.includes("30 days"),
    "the header must record the 30-day purge rule"
  );
});
