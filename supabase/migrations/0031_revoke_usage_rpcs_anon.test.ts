import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0031 (B-P2-1, 2026-12-07):
// `increment_usage()` and `touch_api_key()` were SECURITY DEFINER
// with no grant restriction, so any anonymous caller could inflate
// usage or stamp key usage via PostgREST.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: both grants revoked, execute granted only to the
// service role, and the increment validation bounds. The live proof
// (anonymous POST /rest/v1/rpc/increment_usage and
// /rest/v1/rpc/touch_api_key are rejected, while the app's own flush
// still lands) is the user's own step after the SQL-editor apply —
// until then the anon paths stay open.

const migration = readFileSync(
  new URL("./0031_revoke_usage_rpcs_anon.sql", import.meta.url),
  "utf8"
);

test("usage RPC migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("usage RPC migration revokes execute from public, anon, and authenticated", () => {
  assert.match(
    migration,
    /revoke execute on function public\.increment_usage\(text, text, timestamptz, integer\)\s+from public, anon, authenticated;/i
  );
  assert.match(
    migration,
    /revoke execute on function public\.touch_api_key\(text\)\s+from public, anon, authenticated;/i
  );
});

test("usage RPC migration grants execute only to the service role", () => {
  assert.match(
    migration,
    /grant execute on function public\.increment_usage\(text, text, timestamptz, integer\)\s+to service_role;/i
  );
  assert.match(
    migration,
    /grant execute on function public\.touch_api_key\(text\)\s+to service_role;/i
  );
  assert.ok(
    !/grant execute on function public\.(increment_usage|touch_api_key)\([^)]*\)\s+to (anon|authenticated|public)/i.test(
      migration
    ),
    "neither RPC may be granted back to anon, authenticated, or public"
  );
});

test("increment_usage validates p_count 1-1000 and raises on invalid input", () => {
  assert.match(
    migration,
    /p_count < 1 or p_count > 1000/i,
    "p_count must be bounded 1–1000"
  );
  assert.match(
    migration,
    /raise exception 'increment_usage: p_count must be between 1 and 1000'/,
    "an invalid count must raise so the flush sink sees the failure"
  );
});

test("increment_usage validates p_hour_start is the current or previous hour", () => {
  assert.match(
    migration,
    /p_hour_start <> date_trunc\('hour', p_hour_start\)/i,
    "p_hour_start must be hour-aligned"
  );
  assert.match(
    migration,
    /date_trunc\('hour', now\(\) - interval '1 hour'\)/i,
    "the previous hour is allowed — a bulk flush throttled to once a minute can legitimately cross an hour boundary"
  );
  assert.match(
    migration,
    /raise exception 'increment_usage: p_hour_start must be the current or previous hour'/,
    "an out-of-window hour must raise"
  );
});

test("usage RPC migration changes nothing else", () => {
  // The header comment describes the RPCs in prose, so strip `--`
  // comments before checking for destructive statements.
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(!/drop function/i.test(sqlOnly), "no RPC is dropped");
  assert.ok(!/drop table/i.test(sqlOnly), "never drops a table");
  assert.ok(!/delete from/i.test(sqlOnly), "never deletes rows");
  assert.ok(!/update public\./i.test(sqlOnly), "never rewrites rows");
  // verify_api_key is public by design and match_rag_chunks is
  // safe via auth.uid() — neither may be revoked here.
  assert.ok(
    !/revoke execute on function public\.verify_api_key/i.test(migration),
    "verify_api_key must not be revoked here"
  );
  assert.ok(
    !/revoke execute on function public\.match_rag_chunks/i.test(migration),
    "match_rag_chunks must not be revoked here"
  );
  // Exactly two revokes and two grants, one pair per RPC.
  const revokes = migration.match(/^revoke execute/gim) ?? [];
  assert.equal(revokes.length, 2);
  const grants = migration.match(/^grant execute/gim) ?? [];
  assert.equal(grants.length, 2);
});
