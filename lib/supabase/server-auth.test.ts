import test from "node:test";
import assert from "node:assert/strict";

import {
  getAuthedServerContext,
  requireAuthedServerContext,
} from "./server-auth.ts";

// Fail-closed gate for first-party API routes (auth wall, 2026-11-30):
// no valid session means a 401 Response, never a guest context.
// Only the no-token / malformed-token paths are unit-testable here —
// a valid token needs a live Supabase project, so that path is
// covered by the local prod-server probe instead.

test("getAuthedServerContext returns null without a token", async () => {
  assert.equal(
    await getAuthedServerContext(new Request("https://anvix.test/api/chat")),
    null
  );
  assert.equal(
    await getAuthedServerContext(
      new Request("https://anvix.test/api/chat", {
        headers: { authorization: "Bearer " },
      })
    ),
    null
  );
  assert.equal(
    await getAuthedServerContext(
      new Request("https://anvix.test/api/chat", {
        headers: { authorization: "Basic dXNlcjpwYXNz" },
      })
    ),
    null
  );
});

test("requireAuthedServerContext answers 401 without a token", async () => {
  const result = await requireAuthedServerContext(
    new Request("https://anvix.test/api/chat")
  );
  assert.ok(result instanceof Response);
  assert.equal(result.status, 401);
  assert.deepEqual(await result.json(), { error: "Sign in required." });
});

test("requireAuthedServerContext answers 401 for a malformed token", async () => {
  const result = await requireAuthedServerContext(
    new Request("https://anvix.test/api/chat", {
      headers: { authorization: "Bearer not-a-real-token" },
    })
  );
  // No Supabase env vars in the test runner (or an unreachable
  // project) means verification fails — and the gate still 401s
  // instead of letting the request through.
  assert.ok(result instanceof Response);
  assert.equal(result.status, 401);
});
