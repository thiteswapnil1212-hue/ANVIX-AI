import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0023 (Q2 fix, 2026-12-05; Q0 §3b):
// "Save as template" reverted after reload because the template row
// carried no link back to the message it came from. This migration
// adds that link — user_prompt_templates.source_message_id — so the
// per-message "Saved ✓" marker can be seeded from the fetched
// templates instead of living in session-only state.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: one idempotent ADD COLUMN + index, nothing
// destructive, no RLS change. The live proof (a saved marker
// surviving reload) is the user's own step after the SQL-editor
// apply — until then the code tolerates the missing column and the
// markers stay session-only.

const migration = readFileSync(
  new URL("./0023_user_prompt_templates_source_message.sql", import.meta.url),
  "utf8"
);

test("template source migration adds source_message_id idempotently", () => {
  assert.match(
    migration,
    /alter table public\.user_prompt_templates\s+add column if not exists source_message_id uuid/i
  );
});

test("template source migration indexes the seed lookup", () => {
  assert.match(
    migration,
    /create index if not exists idx_user_prompt_templates_owner_source\s+on public\.user_prompt_templates \(owner_id, source_message_id\)/i
  );
});

test("template source migration adds exactly one column", () => {
  // Count statement lines only — the header prose also mentions
  // "ADD COLUMN IF NOT EXISTS", so anchor to the statement start.
  const adds = migration.match(/^  add column if not exists/gim) ?? [];
  assert.equal(adds.length, 1);
});

test("template source migration has no foreign key on the message", () => {
  // Messages live in the messages table keyed by conversation; a
  // deleted message must not delete the template.
  assert.ok(
    !/references/i.test(migration),
    "source_message_id must not carry a foreign key"
  );
});

test("template source migration changes nothing else", () => {
  assert.ok(!/drop table/i.test(migration), "never drops a table");
  assert.ok(!/drop column/i.test(migration), "never drops a column");
  assert.ok(!/delete from/i.test(migration), "never deletes rows");
  assert.ok(!/update public\./i.test(migration), "never rewrites rows");
  assert.ok(!/create table/i.test(migration), "adds a column only");
  assert.ok(!/create policy/i.test(migration), "no RLS change");
});
