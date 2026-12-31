import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0041 (audit 2026-12-31 part 5):
// scheduled retention purge via pg_cron + orphan backstops.

const migration = readFileSync(
  new URL("./0041_audit_purge_schedule.sql", import.meta.url),
  "utf8"
);

test("0041 purge function covers every stated retention", () => {
  assert.match(
    migration,
    /create or replace function public\.purge_expired_rows/i
  );
  assert.match(migration, /delete from public\.telegram_link_codes/i);
  assert.match(migration, /delete from public\.usage_events/i);
  assert.match(migration, /delete from public\.mcp_tool_calls/i);
  assert.match(
    migration,
    /delete from public\.dismissed_generated_assistants/i
  );
  assert.match(migration, /delete from public\.usage_ledger/i);
  assert.match(migration, /delete from public\.shares s/i);
  assert.match(migration, /deleted_at < now\(\) - interval ''30 days''/i);
});

test("0041 orphan usage rows purge only for missing users", () => {
  assert.match(migration, /caller_key ~ '\^user:/i);
  assert.match(migration, /not exists \(\s+select 1 from auth\.users/i);
});

test("0041 schedules daily via pg_cron, idempotently", () => {
  assert.match(migration, /create extension if not exists pg_cron/i);
  assert.match(migration, /cron\.unschedule\('anvix-daily-purge'\)/i);
  assert.match(migration, /cron\.schedule\(\s+'anvix-daily-purge'/i);
  assert.match(migration, /'17 3 \* \* \*'/i);
  assert.match(migration, /EXTENSION REQUIREMENT/i);
});

test("0041 purge is not caller-executable and stays ANVIX-only", () => {
  assert.match(
    migration,
    /revoke execute on function public\.purge_expired_rows\(\) from authenticated/i
  );
  assert.ok(migration.includes("blhmsgqggprlujkjkyke"));
  assert.ok(migration.includes("afyprzeoadhsaojbqmgf"));
  assert.ok(
    !/delete from storage\.objects/i.test(migration),
    "storage bytes are never SQL-deleted"
  );
});
