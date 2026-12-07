import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0028 (B-P1-3, 2026-12-07):
// `unlink_telegram_account()` was granted to `anon, authenticated`,
// so anyone who knew a victim's Telegram chat id could unlink their
// ANVIX Telegram notifications via PostgREST with no sign-in, no
// webhook secret, and no rate limit.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: both grants revoked, execute granted only to the
// service role, nothing else touched. The live proof (an anonymous
// POST /rest/v1/rpc/unlink_telegram_account is rejected, while the
// bot's /unlink still works) is the user's own step after the
// SQL-editor apply — until then the anon path stays open.

const migration = readFileSync(
  new URL("./0028_revoke_unlink_telegram_account_anon.sql", import.meta.url),
  "utf8"
);

test("unlink migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("unlink migration revokes execute from anon and authenticated", () => {
  assert.match(
    migration,
    /revoke execute on function public\.unlink_telegram_account\(text\)\s+from anon, authenticated;/i
  );
});

test("unlink migration grants execute only to the service role", () => {
  assert.match(
    migration,
    /grant execute on function public\.unlink_telegram_account\(text\)\s+to service_role;/i
  );
  assert.ok(
    !/grant execute on function public\.unlink_telegram_account\(text\)\s+to (anon|authenticated|public)/i.test(
      migration
    ),
    "the RPC must not be granted back to anon, authenticated, or public"
  );
});

test("unlink migration changes nothing else", () => {
  // The header comment describes the RPC body in prose ("an
  // unconditional delete ..."), so strip `--` comments before
  // checking for destructive statements.
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(!/drop function/i.test(sqlOnly), "the RPC itself stays");
  assert.ok(!/drop table/i.test(sqlOnly), "never drops a table");
  assert.ok(!/delete from/i.test(sqlOnly), "never deletes rows");
  assert.ok(!/update public\./i.test(sqlOnly), "never rewrites rows");
  // link_telegram_account keeps its grant here (B-P2-4, F8): no
  // revoke/grant statement may mention it.
  assert.ok(
    !/revoke execute on function public\.link_telegram_account/i.test(migration),
    "link_telegram_account must not be revoked here"
  );
  assert.ok(
    !/grant execute on function public\.link_telegram_account/i.test(migration),
    "link_telegram_account must not be re-granted here"
  );
  // Exactly one revoke and one grant, both on unlink_telegram_account.
  const revokes = migration.match(/^revoke execute/gim) ?? [];
  assert.equal(revokes.length, 1);
  const grants = migration.match(/^grant execute/gim) ?? [];
  assert.equal(grants.length, 1);
});
