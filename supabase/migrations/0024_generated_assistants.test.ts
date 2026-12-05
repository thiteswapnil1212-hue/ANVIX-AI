import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0024 (generated assistants,
// 2026-12-05): the inference call now also proposes up to 3
// assistants from the user's own chats. Proposals land as ordinary
// `assistants` rows, so the picker needs an origin marker to show
// them in a "For you" section — and a dismissed store so a deleted
// assistant is never re-proposed the next day.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: one idempotent ADD COLUMN + index, one new table
// with its own RLS, nothing destructive. The live proof (a
// generated assistant appearing in "For you", a deleted one never
// returning) is the user's own step after the SQL-editor apply —
// until then the code tolerates the missing column/table and no
// proposals land.

const migration = readFileSync(
  new URL("./0024_generated_assistants.sql", import.meta.url),
  "utf8"
);

test("generated migration adds the origin column idempotently", () => {
  assert.match(
    migration,
    /alter table public\.assistants\s+add column if not exists origin text not null default 'user'/i
  );
});

test("generated migration indexes the origin split", () => {
  assert.match(
    migration,
    /create index if not exists idx_assistants_owner_origin\s+on public\.assistants \(owner_id, origin\)/i
  );
});

test("generated migration creates the dismissed store with a (user, name) key", () => {
  assert.match(
    migration,
    /create table if not exists public\.dismissed_generated_assistants \(/i
  );
  assert.match(migration, /primary key \(user_id, name\)/i);
  assert.match(migration, /dismissed_at timestamptz not null default now\(\)/i);
});

test("generated migration gives the dismissed store its own RLS", () => {
  assert.match(
    migration,
    /alter table public\.dismissed_generated_assistants enable row level security/i
  );
  assert.match(
    migration,
    /create policy "dismissed_generated_assistants: own rows" on public\.dismissed_generated_assistants\s+for all using \(auth\.uid\(\) = user_id\) with check \(auth\.uid\(\) = user_id\)/i
  );
});

test("dismissals carry no foreign key to the assistant row", () => {
  // A dismissal must survive the assistant's deletion — that is
  // its whole point — so the name is a plain key, not an FK.
  // (The account cascade on auth.users is the only reference.)
  assert.ok(
    !/references public\.assistants/i.test(migration),
    "dismissed rows must not reference assistants"
  );
});

test("generated migration changes nothing else", () => {
  assert.ok(!/drop table/i.test(migration), "never drops a table");
  assert.ok(!/drop column/i.test(migration), "never drops a column");
  assert.ok(!/delete from/i.test(migration), "never deletes rows");
  assert.ok(!/update public\./i.test(migration), "never rewrites rows");
  // Exactly one new table (the dismissed store); the assistants
  // change is a column add only.
  const creates = migration.match(/^create table if not exists/gim) ?? [];
  assert.equal(creates.length, 1);
});
