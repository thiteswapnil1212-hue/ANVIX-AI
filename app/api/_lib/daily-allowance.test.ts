import assert from "node:assert/strict";
import test from "node:test";

import {
  checkDailyAllowance,
  enforceDailyAllowance,
  secondsToUtcMidnight,
} from "./daily-allowance.ts";
import { resetUsageStaging } from "../../../lib/usage/meter.ts";

function fakeClient(rows: unknown[] | null, error: unknown = null) {
  const query = {
    select: () => query,
    eq: () => query,
    gte: async () => ({ data: rows, error }),
  };
  return { from: () => query } as never;
}

const NOW = new Date("2026-12-31T10:00:00.000Z");

test("under allowance passes, at allowance blocks (mcp 50/day)", async () => {
  resetUsageStaging();
  const under = await checkDailyAllowance(
    fakeClient([
      { scope: "mcp", hour_start: "2026-12-31T09:00:00.000Z", request_count: 49 },
    ]),
    "u1",
    "mcp",
    NOW
  );
  assert.equal(under.over, false);
  assert.equal(under.used, 49);
  assert.equal(under.limit, 50);

  const at = await checkDailyAllowance(
    fakeClient([
      { scope: "mcp", hour_start: "2026-12-31T09:00:00.000Z", request_count: 50 },
    ]),
    "u1",
    "mcp",
    NOW
  );
  assert.equal(at.over, true);
});

test("enforce returns honest 429 shape with Retry-After", async () => {
  resetUsageStaging();
  const response = await enforceDailyAllowance(
    fakeClient([
      { scope: "chat", hour_start: new Date().toISOString(), request_count: 100 },
    ]),
    "u1",
    "chat"
  );
  assert.ok(response);
  assert.equal(response.status, 429);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.code, "daily_allowance_exceeded");
  assert.equal(body.scope, "chat");
  assert.equal(body.limit, 100);
  assert.ok(String(body.error).includes("midnight UTC"));
  assert.ok(Number(response.headers.get("Retry-After")) > 0);
});

test("read failure fails open, never blocks", async () => {
  resetUsageStaging();
  const check = await checkDailyAllowance(
    fakeClient(null, { code: "42P01" }),
    "u1",
    "chat",
    NOW
  );
  assert.equal(check.over, false);
  assert.equal(check.source, "unavailable");
  const response = await enforceDailyAllowance(null, "u1", "chat");
  assert.equal(response, null);
});

test("secondsToUtcMidnight is bounded by a day", () => {
  assert.equal(secondsToUtcMidnight(NOW), 14 * 3600);
});
