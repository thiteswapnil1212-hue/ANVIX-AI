import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0035 (B-P1-3 follow-up, 2026-12-07):
// migration 0028 revoked EXECUTE from `anon, authenticated` and
// granted it to `service_role` — but the function's default PUBLIC
// grant still covered every role, and a live
// has_function_privilege check the same day proved anon and
// authenticated could still execute it. This migration removes the
// PUBLIC entry; 0028 itself is never edited in place (already pushed
// and applied live).
//
// There is no live database in this environment, so these tests pin
// the SQL itself: exactly one revoke, from PUBLIC, on
// unlink_telegram_account, nothing else touched. The live proof (the
// has_function_privilege check returns false for anon, and an
// anonymous POST /rest/v1/rpc/unlink_telegram_account is rejected) is
// the user's own step after the SQL-editor apply — until then the
// anon path stays open.

const migration = readFileSync(
  new URL("./0035_revoke_unlink_telegram_account_public.sql", import.meta.url),
  "utf8"
);

test("unlink PUBLIC-revoke migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("unlink PUBLIC-revoke migration revokes execute from PUBLIC", () => {
  assert.match(
    migration,
    /revoke execute on function public\.unlink_telegram_account\(text\)\s+from public;/i
  );
});

test("unlink PUBLIC-revoke migration grants nothing to anyone", () => {
  // The service-role grant lives in 0028; this file only revokes.
  const grants = migration.match(/^grant execute/gim) ?? [];
  assert.equal(grants.length, 0);
  assert.ok(
    !/grant execute on function public\.unlink_telegram_account/i.test(migration),
    "the RPC must not be granted back to any role"
  );
});

test("unlink PUBLIC-revoke migration changes nothing else", () => {
  // The header comment describes the 0028 gap in prose, so strip
  // `--` comments before checking for destructive statements.
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(!/drop function/i.test(sqlOnly), "the RPC itself stays");
  assert.ok(!/drop table/i.test(sqlOnly), "never drops a table");
  assert.ok(!/delete from/i.test(sqlOnly), "never deletes rows");
  assert.ok(!/update public\./i.test(sqlOnly), "never rewrites rows");
  // link_telegram_account is untouched here (B-P2-4, F8): the
  // `public.` prefix keeps this from matching
  // `public.unlink_telegram_account`.
  assert.ok(
    !/public\.link_telegram_account/i.test(sqlOnly),
    "link_telegram_account must not be touched here"
  );
  // Exactly one revoke, on unlink_telegram_account, from PUBLIC.
  const revokes = migration.match(/^revoke execute/gim) ?? [];
  assert.equal(revokes.length, 1);
});
