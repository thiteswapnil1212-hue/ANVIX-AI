import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A6 item 36: GET /api/usage ran its two independent DB reads
// sequentially — the stored-key lookup waited for the usage_events
// query, so a slow usage read delayed the whole response (and the
// sidebar chip's "Loading usage" skeleton) by a round-trip. Both
// reads are indexed point reads (usage_events on
// idx_usage_events_caller_hour; user_api_keys unique on
// (user_id, provider)), so neither is the slow call on a healthy DB
// — the fix is to run them concurrently, not to guess at a slow
// query. The auth verify is already capped at 2 s
// (VERIFY_TIMEOUT_MS in lib/supabase/server-auth.ts).
//
// No jsdom in this suite, so — like the other usage tests — this
// pins the ordering in source; the live check verifies the
// behaviour (the chip's first-load skeleton resolves faster).
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("A6-36: stored-key lookup starts before the usage query is awaited", () => {
  const keyStart = route.indexOf(
    "const storedPromise = fetchStoredByokKey(userId, token);"
  );
  const queryAwait = route.indexOf("await authed.client");
  const keyAwait = route.indexOf("await storedPromise");
  assert.ok(keyStart !== -1, "the key fetch must be started as a promise");
  assert.ok(queryAwait !== -1, "the usage_events query must exist");
  assert.ok(keyAwait !== -1, "the key promise must be awaited");
  assert.ok(
    keyStart < queryAwait,
    "the key fetch must start before the usage query is awaited — the two reads run concurrently"
  );
  assert.ok(
    keyAwait > queryAwait,
    "the key result is awaited only after the query resolves"
  );
});

test("A6-36: a failed usage query still answers honestly, never a 0", () => {
  // Unchanged by the parallelisation, pinned so a later refactor
  // does not trade the honest state for a fake zero.
  assert.ok(
    route.includes('source: "unavailable"'),
    "a down meter must answer source: unavailable with an empty meter list"
  );
});
