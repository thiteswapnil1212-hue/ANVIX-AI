import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0021 (Wave 2 filler, save prompt as
// template).
//
// There is no live database in this environment, so these tests pin
// the SQL itself: one idempotent table create with the owner + RLS
// shape of `assistants` (0018), nothing destructive. The live proof
// (a saved prompt surviving reload) is the user's own step after the
// SQL-editor apply — until then the code tolerates the missing table.

const migration = readFileSync(
  new URL("./0021_user_prompt_templates.sql", import.meta.url),
  "utf8"
);

test("user templates migration creates the table idempotently", () => {
  assert.match(
    migration,
    /create table if not exists public\.user_prompt_templates/i
  );
});

test("user templates migration has the owner + cascade shape", () => {
  assert.match(migration, /owner_id uuid not null/i);
  assert.match(
    migration,
    /references auth\.users \(id\) on delete cascade/i
  );
  assert.match(migration, /title text not null/i);
  assert.match(migration, /prompt text not null/i);
  assert.match(migration, /category text not null default 'study'/i);
});

test("user templates migration enables RLS with an own-rows policy", () => {
  assert.match(
    migration,
    /alter table public\.user_prompt_templates enable row level security/i
  );
  assert.match(
    migration,
    /create policy "user_prompt_templates: own rows"/i
  );
  assert.match(migration, /auth\.uid\(\) = owner_id/i);
});

test("user templates migration changes nothing else", () => {
  assert.ok(!/drop table/i.test(migration), "never drops a table");
  assert.ok(!/drop column/i.test(migration), "never drops a column");
  assert.ok(!/delete from/i.test(migration), "never deletes rows");
  assert.ok(!/update public\./i.test(migration), "never rewrites rows");
});
