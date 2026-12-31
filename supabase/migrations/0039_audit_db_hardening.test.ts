import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for migration 0039 (audit 2026-12-31 part 5).
// No live database here, so the SQL itself is pinned: view invoker,
// function grants, api_keys guard, shares/linked ownership, checks,
// indexes, NOT NULL backfill, updated_at triggers. 0039 must stay
// safe to run before any app deploy (gated revokes live in 0040).

const migration = readFileSync(
  new URL("./0039_audit_db_hardening.sql", import.meta.url),
  "utf8"
);

test("0039 makes usage_monthly security_invoker and revokes anon", () => {
  assert.match(
    migration,
    /alter view public\.usage_monthly set \(security_invoker = true\)/i
  );
  assert.match(
    migration,
    /revoke select on public\.usage_monthly from anon/i
  );
  assert.match(
    migration,
    /grant select on public\.usage_monthly to authenticated/i
  );
});

test("0039 revokes handle_new_user and locks match_rag_chunks to invoker+authenticated", () => {
  assert.match(
    migration,
    /revoke execute on function public\.handle_new_user\(\) from public/i
  );
  assert.match(migration, /security invoker/i);
  assert.match(
    migration,
    /revoke execute on function public\.match_rag_chunks\(vector, int, uuid\) from anon/i
  );
  assert.match(
    migration,
    /grant execute on function public\.match_rag_chunks\(vector, int, uuid\) to authenticated/i
  );
});

test("0039 guards api_keys caps/scopes/hash and one-way revoke", () => {
  assert.match(migration, /create or replace function public\.guard_api_keys/i);
  assert.match(migration, /new\.daily_cap := 100/i);
  assert.match(migration, /new\.rate_limit_per_min := 30/i);
  assert.match(migration, /a revoked key cannot be un-revoked/i);
  assert.match(
    migration,
    /revoke select \(key_hash\) on public\.api_keys from authenticated/i
  );
  assert.match(migration, /p_key_hash ~ '\^\[0-9a-f\]\{64\}\$'/i);
});

test("0039 shares insert requires owning the linked resource", () => {
  assert.match(
    migration,
    /create policy "shares: owner creates own resource" on public\.shares\s+for insert with check/i
  );
  assert.match(migration, /resource_type = 'chat'/i);
  assert.match(migration, /resource_type = 'project'/i);
  assert.match(migration, /link identity is immutable/i);
});

test("0039 linked ownership covers rag_chunks, assistant_files, memories", () => {
  for (const table of ["rag_chunks", "assistant_files", "memories"]) {
    assert.match(
      migration,
      new RegExp(`create policy "${table}: own rows"`, "i")
    );
  }
  assert.match(migration, /source_chat_id is null/i);
});

test("0039 adds bounds checks, index fixes and NOT NULL backfill", () => {
  assert.match(migration, /api_keys_daily_cap_bounds/i);
  assert.match(migration, /ranking_arm_stats_counters_nonneg/i);
  assert.match(migration, /assistants_origin_values/i);
  assert.match(migration, /not valid/i);
  assert.match(migration, /drop index if exists public\.idx_shares_token/i);
  assert.match(
    migration,
    /create index if not exists idx_messages_user_created/i
  );
  assert.match(
    migration,
    /alter table public\.messages alter column pinned set not null/i
  );
  assert.match(
    migration,
    /alter table public\.messages alter column follow_ups set not null/i
  );
});

test("0039 installs updated_at triggers and stays ANVIX-only", () => {
  assert.match(
    migration,
    /create or replace function public\.touch_updated_at/i
  );
  assert.match(migration, /trg_touch_updated_at/i);
  for (const table of ["profiles", "conversations", "mcp_connections"]) {
    assert.ok(migration.includes(`'${table}'`), `trigger covers ${table}`);
  }
  assert.ok(migration.includes("blhmsgqggprlujkjkyke"));
  assert.ok(migration.includes("afyprzeoadhsaojbqmgf"));
  assert.ok(!/drop table/i.test(migration), "never drops a table");
});
