import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0029 (B-P1-1 + B-P2-5, 2026-12-07):
// migration 0007 defined `share_comments` as (share_link_id,
// author_id, body) plus a `share_links` table, while 0001/0014
// define it as (share_id, author_user_id, author_name, body) plus
// a `shares` table — and the live code uses only the 0001/0014
// shape. The canonical system is `shares`; the 0007 system is dead
// and is dropped here, along with the RPCs (get_shared_resource
// also leaked the owner's user_id, B-P2-5).
//
// There is no live database in this environment, so a true
// apply-order test (0001–0026 + this file against a fresh database,
// zero errors) is NOT feasible here — these tests pin the SQL text
// and the ordering/idempotency invariants instead. The live proof
// (share_links + both RPCs gone; share_comments in the canonical
// shape; comment read/write working) is the user's own step after
// the SQL-editor apply. See the RESIDUAL note in the migration:
// a from-scratch apply still trips on 0007's policies — this file
// cannot rewrite history, and 0007 is never edited in place.

const migration = readFileSync(
  new URL("./0029_drop_dead_share_links_system.sql", import.meta.url),
  "utf8"
);

test("share cleanup migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("share cleanup migration drops both dead RPCs", () => {
  assert.match(
    migration,
    /drop function if exists public\.get_shared_resource\(text\);/i
  );
  assert.match(
    migration,
    /drop function if exists public\.get_share_comments\(text\);/i
  );
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(
    !/create or replace function public\.get_shared_resource/i.test(sqlOnly),
    "get_shared_resource must not be recreated"
  );
  assert.ok(
    !/create or replace function public\.get_share_comments/i.test(sqlOnly),
    "get_share_comments must not be recreated"
  );
});

test("share cleanup migration drops the dead share_links table and never recreates it", () => {
  assert.match(migration, /drop table if exists public\.share_links;/i);
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(
    !/create table if not exists public\.share_links/i.test(sqlOnly),
    "share_links must never be recreated"
  );
});

test("share cleanup migration repairs a 0007-shaped comments table only when it exists", () => {
  // The repair is conditional on the dead columns existing, so the
  // file is idempotent and a no-op on the canonical shape.
  assert.match(
    migration,
    /column_name = 'share_link_id'/i
  );
  assert.match(
    migration,
    /information_schema\.columns[\s\S]*?table_name = 'share_comments'/i
  );
  // The recreated table is the exact canonical 0001/0014 shape.
  assert.match(
    migration,
    /share_id uuid not null references public\.shares \(id\) on delete cascade/i
  );
  assert.match(
    migration,
    /author_user_id uuid references auth\.users \(id\) on delete set null/i
  );
  assert.match(migration, /author_name text not null default 'Guest'/i);
  assert.match(
    migration,
    /body text not null check \(char_length\(body\) between 1 and 2000\)/i
  );
  assert.match(
    migration,
    /create index if not exists idx_share_comments_share_created\s+on public\.share_comments \(share_id, created_at asc\)/i
  );
  assert.match(
    migration,
    /create policy "share_comments: share owner reads" on public\.share_comments/i
  );
  assert.match(
    migration,
    /create policy "share_comments: share owner deletes" on public\.share_comments/i
  );
  // The dead 0007 policies are dropped before the repair.
  assert.match(
    migration,
    /drop policy if exists "share_comments: read own \+ active links" on public\.share_comments;/i
  );
});

test("share cleanup migration records the from-scratch residual honestly", () => {
  // A fresh 0001–0026 apply still trips on 0007's policies; this
  // file cannot fix history, and 0007 is never edited in place.
  // The test pins that the limitation is stated in the file, not
  // hidden — the live apply is the repair that matters.
  assert.match(migration, /RESIDUAL/i);
  assert.match(migration, /0007's policies still/i);
  assert.match(migration, /NEVER edited in place/i);
  assert.ok(
    !/edit 0007/i.test(migration.replace(/NEVER edited in place/i, "")),
    "no step in the file edits 0007"
  );
});

test("share cleanup migration drops nothing live", () => {
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  // Only the dead objects go: share_links, the two RPCs, and — only
  // when it has the dead shape — the 0007 share_comments table,
  // which is recreated in the same file.
  assert.ok(!/drop table public\.shares/i.test(sqlOnly), "shares stays");
  assert.ok(
    !/drop table public\.share_reports/i.test(sqlOnly),
    "share_reports stays"
  );
  assert.ok(!/delete from/i.test(sqlOnly), "never deletes rows");
  assert.ok(!/drop function if exists public\.verify_api_key/i.test(sqlOnly));
});
