import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0040 (audit 2026-12-31 part 5).
// 0040 is GATED: the header must keep naming every app change that
// has to deploy before the revokes run, and every RPC must stay
// own-row (auth.uid()) + authenticated-only.

const migration = readFileSync(
  new URL("./0040_audit_column_revokes_rpc.sql", import.meta.url),
  "utf8"
);

test("0040 header gates the run on the app changes", () => {
  assert.match(migration, /GATED — DO NOT RUN/i);
  for (const needle of [
    "lib/api-keys.ts",
    "lib/google/connections.ts",
    "lib/mcp/connections.ts",
    "link-code/route.ts",
    "app/api/byok/route.ts",
    "fetchPublicAssistantByShareToken",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]) {
    assert.ok(migration.includes(needle), `gate names ${needle}`);
  }
});

test("0040 revokes api_keys limit/scope/revoke columns, revoke via RPC", () => {
  assert.match(
    migration,
    /revoke update \(id, user_id, key_hash, key_prefix, scopes,/i
  );
  assert.match(migration, /daily_cap, last_used_at,\s+revoked_at, created_at\)/i);
  assert.match(
    migration,
    /create or replace function public\.revoke_own_api_key/i
  );
  assert.match(migration, /user_id = auth\.uid\(\)/i);
});

test("0040 verify_api_key is service-role only", () => {
  assert.match(
    migration,
    /revoke execute on function public\.verify_api_key\(text\) from anon/i
  );
  assert.match(
    migration,
    /revoke execute on function public\.verify_api_key\(text\) from authenticated/i
  );
  assert.match(
    migration,
    /grant execute on function public\.verify_api_key\(text\) to service_role/i
  );
});

test("0040 ciphertext columns are revoked, read/save via own-row RPCs", () => {
  assert.match(
    migration,
    /revoke select \(encrypted_refresh_token, encrypted_access_token\)\s+on public\.google_connections from authenticated/i
  );
  assert.match(
    migration,
    /revoke select \(encrypted_access_token, encrypted_refresh_token\)\s+on public\.mcp_connections from authenticated/i
  );
  for (const fn of [
    "get_own_google_connection",
    "save_own_google_connection",
    "get_own_mcp_connection",
    "save_own_mcp_pat",
    "save_own_byok_key",
  ]) {
    assert.match(
      migration,
      new RegExp(`create or replace function public\\.${fn}`, "i")
    );
  }
});

test("0040 audit log and link codes are read-only, writes via RPC", () => {
  assert.match(
    migration,
    /create policy "mcp_tool_calls: own rows read-only" on public\.mcp_tool_calls\s+for select/i
  );
  assert.match(
    migration,
    /revoke insert, update, delete on public\.mcp_tool_calls from authenticated/i
  );
  assert.match(
    migration,
    /create or replace function public\.record_mcp_tool_call/i
  );
  assert.match(
    migration,
    /create policy "telegram_link_codes: own rows read-only"/i
  );
  assert.match(
    migration,
    /create or replace function public\.mint_telegram_link_code/i
  );
  assert.match(migration, /interval '10 minutes'/i);
});

test("0040 assistants anon exposure closed, token RPC returns safe columns", () => {
  assert.match(
    migration,
    /create policy "assistants: public read" on public\.assistants\s+for select to authenticated/i
  );
  assert.match(
    migration,
    /revoke select \(share_token, owner_id\) on public\.assistants from anon/i
  );
  assert.match(
    migration,
    /create or replace function public\.get_public_assistant_by_share_token/i
  );
  const rpcBody = migration.slice(
    migration.indexOf(
      "create or replace function public.get_public_assistant_by_share_token"
    )
  );
  const selectList = rpcBody.slice(0, rpcBody.indexOf("from public.assistants"));
  assert.ok(!/owner_id/.test(selectList), "RPC never returns owner_id");
});

test("0040 stays ANVIX-only and drops no table", () => {
  assert.ok(migration.includes("blhmsgqggprlujkjkyke"));
  assert.ok(migration.includes("afyprzeoadhsaojbqmgf"));
  assert.ok(!/drop table/i.test(migration), "never drops a table");
});
