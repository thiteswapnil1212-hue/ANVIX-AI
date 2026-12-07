import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0034 (B-P2-2, 2026-12-07):
// RLS checked `user_id` only, never linked-resource ownership —
// messages could be planted in another user's conversation, and
// rag_documents / projects could point at another user's Space.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: the both-sides policy text for each of the three
// tables, and nothing else touched. The live proof (a planted
// message insert rejected at the DB; legitimate sync / upload /
// space assignment still working after the SQL-editor apply) is
// the user's own step.
//
// HONEST SCOPE: this migration blocks NEW violating writes only —
// it does not audit or clean pre-existing rows, and it deliberately
// does NOT touch the `shares` policy (that link is closed at the
// app layer by the ownership check in `createShare`,
// lib/share/owner.ts — see the migration header for why). These
// tests pin that boundary: no `shares` policy statement may appear
// here, so a future edit cannot silently claim the DB closes it.

const migration = readFileSync(
  new URL("./0034_linked_resource_ownership.sql", import.meta.url),
  "utf8"
);

test("linked-resource migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("linked-resource migration is idempotent", () => {
  assert.match(migration, /Idempotent — safe to re-run/i);
  // Every policy it creates is dropped first.
  const drops = migration.match(/drop policy if exists/g) ?? [];
  const creates = migration.match(/create policy/g) ?? [];
  assert.equal(drops.length, 3);
  assert.equal(creates.length, 3);
});

test("messages policy requires owning both the message and its conversation", () => {
  // Mirror of the space_conversations both-sides pattern (0003):
  // the conversation-ownership EXISTS check must appear in BOTH
  // the using clause and the with check clause of the messages
  // policy — a using-only check would still let a plant be
  // inserted, a with-check-only one would still let it be read.
  const policy = migration.match(
    /create policy "messages: own rows" on public\.messages[\s\S]*?;/i
  );
  assert.ok(policy, "messages policy must exist");
  const text = policy[0];
  assert.match(text, /auth\.uid\(\) = user_id/);
  const conversationChecks = text.match(
    /exists \(select 1 from public\.conversations c where c\.id = conversation_id and c\.user_id = auth\.uid\(\)\)/g
  ) ?? [];
  assert.equal(
    conversationChecks.length,
    2,
    "the conversation-ownership check must appear in both using and with check"
  );
  assert.match(text, /for all/i);
  assert.match(text, /using \(/i);
  assert.match(text, /with check \(/i);
});

test("rag_documents policy allows only a null or caller-owned space on write", () => {
  const policy = migration.match(
    /create policy "rag_documents: own rows" on public\.rag_documents[\s\S]*?;/i
  );
  assert.ok(policy, "rag_documents policy must exist");
  const text = policy[0];
  // Reads unchanged: using stays exactly owner-only.
  assert.match(text, /using \(auth\.uid\(\) = user_id\)/i);
  // Writes: space_id must be null or an owned Space.
  assert.match(text, /space_id is null/i);
  assert.match(
    text,
    /exists \(select 1 from public\.spaces s where s\.id = space_id and s\.user_id = auth\.uid\(\)\)/i
  );
});

test("projects policy allows only a null or caller-owned space on write", () => {
  const policy = migration.match(
    /create policy "projects: own rows" on public\.projects[\s\S]*?;/i
  );
  assert.ok(policy, "projects policy must exist");
  const text = policy[0];
  // Reads unchanged: using stays exactly owner-only.
  assert.match(text, /using \(auth\.uid\(\) = user_id\)/i);
  assert.match(text, /space_id is null/i);
  assert.match(
    text,
    /exists \(select 1 from public\.spaces s where s\.id = space_id and s\.user_id = auth\.uid\(\)\)/i
  );
});

test("linked-resource migration does not touch the shares policy", () => {
  // Deliberate boundary: shares is closed at the app layer by
  // createShare (lib/share/owner.ts). If a future edit adds a
  // shares policy here, this test must be updated on purpose, with
  // the revoke/list consequences for dangling shares re-checked.
  assert.ok(
    !/on public\.shares/i.test(migration),
    "no shares policy statement may appear in this migration"
  );
  assert.ok(
    !/rag_chunks/i.test(migration.replace(/^--.*$/gm, "")),
    "rag_chunks is out of scope for this migration"
  );
});

test("linked-resource migration changes nothing else", () => {
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(!/drop table/i.test(sqlOnly), "never drops a table");
  assert.ok(!/drop function/i.test(sqlOnly), "never drops a function");
  assert.ok(!/alter table/i.test(sqlOnly), "never alters a table");
  assert.ok(!/create (or replace )?(function|trigger)/i.test(sqlOnly), "no function or trigger");
  assert.ok(!/revoke /i.test(sqlOnly), "no grant changes here");
  assert.ok(!/grant /i.test(sqlOnly), "no grant changes here");
  assert.ok(!/insert into/i.test(sqlOnly), "never inserts rows");
  assert.ok(!/update public\./i.test(sqlOnly), "never rewrites rows");
  assert.ok(!/delete from/i.test(sqlOnly), "never deletes rows");
  // Exactly three policies, one per linked table.
  const policies = sqlOnly.match(/create policy/g) ?? [];
  assert.equal(policies.length, 3);
});
