import test from "node:test";
import assert from "node:assert/strict";

import {
  flushUsageBucketNow,
  flushUsageBuckets,
  hourStartIso,
  recordUsage,
  resetUsageStaging,
  unflushedTodayCounts,
} from "./meter.ts";

test("write-through flushes a completed send immediately, inside the bulk throttle window", async () => {
  resetUsageStaging();
  const t = new Date("2026-11-22T14:10:00Z");
  const hourStart = hourStartIso(t);

  // A bulk flush just ran, so the 1-minute throttle window is open:
  // the bulk path would skip anything recorded now.
  const neverCalled = async () => {
    throw new Error("bulk sink must not run on an empty flush");
  };
  await flushUsageBuckets(neverCalled, 1_000_000);

  // The completed send, plus an unrelated bucket for another scope.
  recordUsage("chat", "user:u1", t);
  recordUsage("chat", "user:u1", t);
  recordUsage("build", "user:u1", t);

  let bulkCalls = 0;
  const bulkSkipped = await flushUsageBuckets(
    async () => {
      bulkCalls += 1;
      return true;
    },
    1_000_000 + 10_000
  );
  assert.equal(bulkSkipped.skipped, true);
  assert.equal(bulkCalls, 0);

  // Write-through: the just-completed chat send flushes right now,
  // 10s after the last bulk flush — the throttle does not stop it.
  const written: Array<{ scope: string; count: number }> = [];
  const result = await flushUsageBucketNow(
    async (row) => {
      written.push({ scope: row.scope, count: row.count });
      return true;
    },
    "user:u1",
    "chat",
    hourStart,
    1_000_000 + 10_000
  );
  assert.equal(result.flushed, true);
  assert.equal(result.skipped, false);
  assert.deepEqual(written, [{ scope: "chat", count: 2 }]);

  // Only the chat bucket moved: the build bucket is still staged
  // for the next bulk flush.
  assert.deepEqual(unflushedTodayCounts("user:u1", "2026-11-22"), {
    chat: 0,
    build: 1,
    agent: 0,
    generate: 0,
    mcp: 0,
  });

  // A second write-through right after finds nothing pending.
  const again = await flushUsageBucketNow(
    async () => true,
    "user:u1",
    "chat",
    hourStart,
    1_000_000 + 11_000
  );
  assert.equal(again.flushed, false);

  // The bulk flush is unharmed: after its window it still picks up
  // the remaining build bucket.
  const bulk = await flushUsageBuckets(async () => true, 1_000_000 + 61_000);
  assert.equal(bulk.flushedBuckets, 1);
  resetUsageStaging();
});
