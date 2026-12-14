import test from "node:test";
import assert from "node:assert/strict";

import {
  aggregateTodayUsage,
  flushUsageBucketNow,
  hourStartIso,
  recordUsage,
  resetUsageStaging,
} from "./meter.ts";
import type { UsageEventRow } from "./meter.ts";

test("the count read back right after a send is current, even from a fresh instance", async () => {
  // Durable rows before the send: 40 chat requests earlier today.
  // Rows are already scoped to this caller (the route filters by
  // caller_key), so the fake store is per-caller like the real one.
  const dbRows: UsageEventRow[] = [
    { scope: "chat", hour_start: "2026-11-22T09:00:00.000Z", request_count: 40 },
  ];
  // Fake `increment_usage` RPC: upsert one row per scope + hour.
  const incrementUsage = async (row: {
    scope: string;
    hourStart: string;
    count: number;
  }) => {
    const existing = dbRows.find(
      (r) => r.scope === row.scope && r.hour_start === row.hourStart
    );
    if (existing) existing.request_count += row.count;
    else
      dbRows.push({
        scope: row.scope,
        hour_start: row.hourStart,
        request_count: row.count,
      });
    return true;
  };

  const t = new Date("2026-11-22T14:10:00Z");
  const dayIso = "2026-11-22";

  // The completed send, recorded on this instance.
  resetUsageStaging();
  recordUsage("chat", "user:u1", t);

  // Contrast — the pre-fix shape: without a flush, a different
  // instance (empty staging, simulated by reset) reads only the
  // durable rows and still sees the stale 40.
  resetUsageStaging();
  assert.deepEqual(aggregateTodayUsage(dbRows, "user:u1", dayIso).chat, 40);

  // With the fix: record the send again and write-through flush it.
  resetUsageStaging();
  recordUsage("chat", "user:u1", t);
  const flushed = await flushUsageBucketNow(
    incrementUsage,
    "user:u1",
    "chat",
    hourStartIso(t),
    1_000_000
  );
  assert.equal(flushed.flushed, true);

  // A fresh instance (empty staging) reading the durable rows right
  // after the send now sees the current count, 41.
  resetUsageStaging();
  assert.deepEqual(aggregateTodayUsage(dbRows, "user:u1", dayIso), {
    chat: 41,
    build: 0,
    agent: 0,
    generate: 0,
    mcp: 0,
  });
  resetUsageStaging();
});
