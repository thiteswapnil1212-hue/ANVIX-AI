import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0030 (B-P1-2, 2026-12-07):
// migration 0005 revokes SELECT (encrypted_key) from
// `authenticated`, but the only read path selected that column
// through an authed client — so a stored BYOK key could never be
// read back (GET /api/byok always reported hasKey: false, chats
// silently fell back to the shared key). Design (a): read the
// ciphertext through a narrow SECURITY DEFINER function, same
// pattern as verify_api_key, and keep the revoke.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: the RPC shape, the own-row check, the grants,
// and the kept revoke. The live proof (save → GET hasKey: true →
// chat resolves source: "byok") is the user's own step after the
// SQL-editor apply.

const migration = readFileSync(
  new URL("./0030_byok_read_via_security_definer_rpc.sql", import.meta.url),
  "utf8"
);

test("byok RPC migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("byok RPC migration creates get_own_byok_key as SECURITY DEFINER", () => {
  assert.match(
    migration,
    /create or replace function public\.get_own_byok_key\(\s*p_user_id uuid,\s*p_provider text\s*\)/i
  );
  assert.match(migration, /security definer/i);
  assert.match(migration, /set search_path = public/i);
});

test("byok RPC migration returns only the four columns the read path needs", () => {
  assert.match(migration, /encrypted_key text/i);
  assert.match(migration, /key_hint text/i);
  assert.match(migration, /is_valid boolean/i);
  assert.match(migration, /last_validated_at timestamptz/i);
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(
    !/select \*/i.test(sqlOnly),
    "the RPC must select explicit columns, never *"
  );
});

test("byok RPC migration restricts the read to the caller's own row", () => {
  assert.match(migration, /where user_id = p_user_id/i);
  assert.match(migration, /and provider = p_provider/i);
  assert.match(migration, /and auth\.uid\(\) = p_user_id/i);
});

test("byok RPC migration grants execute to authenticated only", () => {
  assert.match(
    migration,
    /revoke execute on function public\.get_own_byok_key\(uuid, text\)\s+from public;/i
  );
  assert.match(
    migration,
    /grant execute on function public\.get_own_byok_key\(uuid, text\)\s+to authenticated;/i
  );
  assert.ok(
    !/grant execute on function public\.get_own_byok_key\(uuid, text\)\s+to (anon|public|service_role)/i.test(
      migration
    ),
    "the RPC must not be granted to anon, public, or service_role"
  );
});

test("byok RPC migration keeps the 0005 column revoke", () => {
  assert.match(
    migration,
    /revoke select \(encrypted_key\) on public\.user_api_keys from authenticated;/i
  );
});

test("byok RPC migration changes nothing else", () => {
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(!/drop table/i.test(sqlOnly), "never drops a table");
  assert.ok(!/drop column/i.test(sqlOnly), "never drops a column");
  assert.ok(!/delete from/i.test(sqlOnly), "never deletes rows");
  assert.ok(!/update public\./i.test(sqlOnly), "never rewrites rows");
  assert.ok(
    !/alter table public\.user_api_keys/i.test(sqlOnly),
    "the table shape is untouched"
  );
  // Exactly one function created, one revoke + one grant on it.
  const creates =
    migration.match(/^create or replace function/gim) ?? [];
  assert.equal(creates.length, 1);
});
