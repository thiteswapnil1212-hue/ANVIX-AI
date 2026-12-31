import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract test for the 0007 tombstone (audit 2026-12-31 part 5,
// F-08): the file must create/alter/drop NOTHING, so a fresh chain
// applies cleanly and re-running it live cannot resurrect the dead
// share_links system or the leaky get_shared_resource().

const migration = readFileSync(
  new URL("./0007_share_links.sql", import.meta.url),
  "utf8"
);
const codeOnly = migration
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n");

test("0007 is a no-op tombstone", () => {
  assert.match(migration, /TOMBSTONE/i);
  assert.ok(!/create table/i.test(codeOnly), "creates no table");
  assert.ok(!/create (or replace )?function/i.test(codeOnly), "creates no function");
  assert.ok(!/create policy/i.test(codeOnly), "creates no policy");
  assert.ok(!/alter table/i.test(codeOnly), "alters nothing");
  assert.ok(!/drop /i.test(codeOnly), "drops nothing");
  assert.match(codeOnly, /raise notice/i);
});

test("0007 records why it was edited and points at 0029", () => {
  assert.match(migration, /0029/);
  assert.match(migration, /Live-apply implications: NONE/i);
  assert.ok(migration.includes("afyprzeoadhsaojbqmgf"));
});
