import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0038 (MCP Phase 1 — mcp_connections +
// mcp_tool_calls). No live database here, so the SQL itself is
// pinned: idempotent creates, FK cascade (account deletion), RLS
// own-row WITH CHECK, audit table stores no args/results, and the
// encryption-format warning (byok format ONLY, never user-keys).

const migration = readFileSync(
  new URL("./0038_mcp_connections.sql", import.meta.url),
  "utf8"
);

test("0038 creates mcp_connections idempotently with cascade + unique", () => {
  assert.match(
    migration,
    /create table if not exists public\.mcp_connections/i
  );
  assert.match(
    migration,
    /user_id uuid not null references auth\.users \(id\) on delete cascade/i
  );
  assert.match(migration, /unique \(user_id, server_id\)/i);
  assert.match(migration, /enabled boolean not null default true/i);
  assert.match(migration, /encrypted_access_token text/i);
});

test("0038 creates the audit table without args/results columns", () => {
  assert.match(
    migration,
    /create table if not exists public\.mcp_tool_calls/i
  );
  assert.match(migration, /tool_name text not null/i);
  assert.match(migration, /duration_ms integer/i);
  const codeOnly = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.ok(!/\barguments\b/i.test(codeOnly), "no arguments column");
  assert.ok(!/\bresult\b/i.test(codeOnly), "no result column");
});

test("0038 enables RLS with own-row with-check policies on both tables", () => {
  assert.match(
    migration,
    /alter table public\.mcp_connections enable row level security/i
  );
  assert.match(
    migration,
    /alter table public\.mcp_tool_calls enable row level security/i
  );
  const policies = migration.match(
    /for all using \(auth\.uid\(\) = user_id\) with check \(auth\.uid\(\) = user_id\)/gi
  );
  assert.equal(policies?.length, 2);
});

test("0038 pins the byok crypto format and the ANVIX project only", () => {
  assert.ok(migration.includes("lib/byok/crypto.ts"));
  assert.ok(migration.includes("NEVER lib/crypto/user-keys.ts"));
  assert.ok(migration.includes("blhmsgqggprlujkjkyke"));
  assert.ok(migration.includes("afyprzeoadhsaojbqmgf"));
  assert.ok(!/drop table/i.test(migration), "never drops a table");
});
