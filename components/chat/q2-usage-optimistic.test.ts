import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q2-3: the usage counter lagged ~1 message DESPITE the P2-28
// nonce bump on every send completion (ChatLayout finally block).
// Mechanism, established from code (not guessed):
//   - app/api/chat/route.ts records each send with recordUsage()
//     into a PER-INSTANCE in-memory staging bucket, BEFORE the
//     stream starts, then calls flushUsageInBackground().
//   - lib/usage/meter.ts flushUsageBuckets() throttles to at most
//     one flush per minute per instance (FLUSH_MIN_INTERVAL_MS).
//   - app/api/usage/route.ts reads the DB rows PLUS
//     unflushedTodayCounts() from the staging map of the instance
//     serving THAT request — on Vercel serverless, almost
//     certainly a different instance than the one that served
//     the chat request.
// So the chip refetch right after a send sees the DB rows only;
// the just-completed send lands only when a later request flushes
// it on the same instance — i.e. on the NEXT send's refetch.
// A delayed second refetch cannot fix this: no refetch triggers a
// flush. The fix is display-side: the chip shows max(server,
// baseline + sends since baseline) until the server catches up.
//
// No jsdom in this suite, so — like the P2-28 tests — these pin
// the mechanism and the formula in source; the live check verifies
// the behaviour (send once, the chip increments on the same
// reload, no jump on the next send).

const sidebarFooter = readFileSync(
  new URL("./SidebarFooter.tsx", import.meta.url),
  "utf8"
);
const chatSidebar = readFileSync(
  new URL("./ChatSidebar.tsx", import.meta.url),
  "utf8"
);
const meter = readFileSync(
  new URL("../../lib/usage/meter.ts", import.meta.url),
  "utf8"
);
const chatRoute = readFileSync(
  new URL("../../app/api/chat/route.ts", import.meta.url),
  "utf8"
);
const usageRoute = readFileSync(
  new URL("../../app/api/usage/route.ts", import.meta.url),
  "utf8"
);

test("Q2-3: the lag mechanism — chat records into staging, flush throttled to 1/min", () => {
  assert.ok(
    chatRoute.includes('recordUsage("chat", callerIdentity);'),
    "the chat route must record usage per request"
  );
  assert.ok(
    meter.includes("FLUSH_MIN_INTERVAL_MS = 60_000"),
    "the staging flush must be throttled to once a minute"
  );
  assert.ok(
    meter.includes("if (nowMs - lastFlushAttemptMs < FLUSH_MIN_INTERVAL_MS)"),
    "a flush inside the window must be skipped, leaving the count staged"
  );
});

test("Q2-3: the lag mechanism — /api/usage only sees its own instance's staging", () => {
  assert.ok(
    usageRoute.includes("aggregateTodayUsage("),
    "the usage route must merge DB rows with staging"
  );
  assert.ok(
    meter.includes("export function unflushedTodayCounts("),
    "the merge must read the in-memory staging buckets"
  );
  assert.ok(
    meter.includes("const staging = new Map<string, StagingBucket>();"),
    "the staging must be module-level per-instance memory"
  );
});

test("Q2-3: the chip baselines the server count + nonce at first load", () => {
  assert.ok(
    sidebarFooter.includes(
      "const [usageBaseline, setUsageBaseline] = useState"
    ),
    "UsageChip must keep a baseline in state"
  );
  assert.ok(
    sidebarFooter.includes("nonce: nonceAtFetch,"),
    "the baseline must record the nonce the fetch corresponds to"
  );
  assert.ok(
    sidebarFooter.includes(
      "if (prev && prev.date === status.date) return prev;"
    ),
    "the baseline must reset on a UTC-day rollover"
  );
});

test("Q2-3: the chip displays max(server, baseline + sends since baseline)", () => {
  assert.ok(
    sidebarFooter.includes(
      "baseline.used + Math.max(0, usageRefreshNonce - baseline.nonce)"
    ),
    "the optimistic count must add sends since the baseline"
  );
  assert.ok(
    sidebarFooter.includes(
      "const displayUsed = Math.max(chatMeter.used, optimisticUsed);"
    ),
    "the display must take the max of server and optimistic"
  );
  assert.ok(
    sidebarFooter.includes("Chat today: ${displayUsed}"),
    "the label must use the display count, not the raw server count"
  );
  assert.ok(
    sidebarFooter.includes("{displayUsed}/{chatMeter.limit}"),
    "the count must use the display count"
  );
  assert.ok(
    sidebarFooter.includes("style={{ width: `${displayPercent}%` }}"),
    "the bar must use the display percent"
  );
});

test("Q2-3: the raw nonce reaches the chip through the sidebar", () => {
  assert.ok(
    chatSidebar.includes("usageRefreshNonce={usageRefreshNonce}"),
    "ChatSidebar must pass the raw nonce to SidebarFooter"
  );
  assert.ok(
    sidebarFooter.includes("usageRefreshNonce={usageRefreshNonce}"),
    "SidebarFooter must pass the raw nonce to UsageChip"
  );
  assert.ok(
    sidebarFooter.includes("usageRefreshNonce?: number;"),
    "the nonce prop must be declared"
  );
});
