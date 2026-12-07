import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0032 (B-P2-4, 2026-12-07):
// `link_telegram_account()` was granted to `anon, authenticated`
// and returned the linked user id on success — a success/failure
// oracle callable directly via PostgREST — and its code consume
// was check-then-update, so two concurrent calls with the same
// code could both link.
//
// There is no live database in this environment, so these tests pin
// the SQL itself: the anon/authenticated grants revoked, execute
// granted only to the service role, and the consume as one atomic
// UPDATE ... RETURNING. The live proof (an anonymous POST
// /rest/v1/rpc/link_telegram_account is rejected, while a genuine
// /start <code> still links) is the user's own step after the
// SQL-editor apply — until then the anon path stays open.

const migration = readFileSync(
  new URL("./0032_link_telegram_account_service_role.sql", import.meta.url),
  "utf8"
);

test("link migration targets the ANVIX project only", () => {
  assert.match(migration, /blhmsgqggprlujkjkyke/);
  assert.match(migration, /NEVER run against the SkillGrid project/);
  assert.match(migration, /afyprzeoadhsaojbqmgf/);
});

test("link migration revokes execute from public, anon, and authenticated", () => {
  assert.match(
    migration,
    /revoke execute on function public\.link_telegram_account\(text, text, text\)\s+from public, anon, authenticated;/i
  );
});

test("link migration grants execute only to the service role", () => {
  assert.match(
    migration,
    /grant execute on function public\.link_telegram_account\(text, text, text\)\s+to service_role;/i
  );
  assert.ok(
    !/grant execute on function public\.link_telegram_account\(text, text, text\)\s+to (anon|authenticated|public)/i.test(
      migration
    ),
    "the RPC must not be granted back to anon, authenticated, or public"
  );
});

test("link migration consumes the code atomically in one UPDATE", () => {
  const fn = migration.indexOf(
    "create or replace function public.link_telegram_account"
  );
  assert.ok(fn > -1, "the RPC must be re-created");
  const fnBody = migration.slice(fn);
  // One UPDATE claims the code and returns the owner; no separate
  // SELECT-then-UPDATE pair may remain.
  assert.match(
    fnBody,
    /update public\.telegram_link_codes\s+set used_at = now\(\)\s+where code = p_code\s+and used_at is null\s+and expires_at > now\(\)\s+returning user_id into v_user_id;/i
  );
  assert.ok(
    !/select user_id into v_user_id\s+from public\.telegram_link_codes/i.test(
      fnBody
    ),
    "the old check-then-update SELECT must be gone"
  );
  // The link upsert and the return are unchanged.
  assert.ok(
    fnBody.includes("on conflict (user_id) do update set"),
    "the link upsert must stay"
  );
  assert.ok(
    fnBody.includes("return v_user_id;"),
    "the RPC must still return the linked user id to its (service-role) caller"
  );
});

test("link migration changes nothing else", () => {
  // The header comment describes the RPCs in prose, so strip `--`
  // comments before checking for destructive statements.
  const sqlOnly = migration.replace(/^--.*$/gm, "");
  assert.ok(!/drop function/i.test(sqlOnly), "no RPC is dropped");
  assert.ok(!/drop table/i.test(sqlOnly), "never drops a table");
  // unlink_telegram_account keeps its 0028 grants: no revoke/grant
  // statement may mention it here.
  assert.ok(
    !/revoke execute on function public\.unlink_telegram_account/i.test(
      migration
    ),
    "unlink_telegram_account must not be revoked here (0028 already did it)"
  );
  assert.ok(
    !/grant execute on function public\.unlink_telegram_account/i.test(
      migration
    ),
    "unlink_telegram_account must not be re-granted here"
  );
  // Exactly one revoke and one grant, both on link_telegram_account.
  const revokes = migration.match(/^revoke execute/gim) ?? [];
  assert.equal(revokes.length, 1);
  const grants = migration.match(/^grant execute/gim) ?? [];
  assert.equal(grants.length, 1);
});
