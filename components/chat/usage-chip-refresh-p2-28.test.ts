import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-28: the usage chip went stale after a stopped/failed send — the
// P5 #7 nonce bump was gated on success, by design. A stopped send
// served a partial stream and a failed send may still have been
// recorded server-side, so either can move the count. The fix
// refreshes the chip on every send completion, using the same
// refresh path as the success path.
//
// No jsdom in this suite, so — like the P5/P6 tests — these pin the
// mechanism in source; the live check verifies the behaviour (stop
// a send mid-stream, watch the footer chip refetch).
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

test("P2-28: the send finally bumps the usage nonce unconditionally", () => {
  // The P2-28 finally block is the one carrying the marker comment.
  const marker = chatLayout.indexOf("P2-28: refresh the usage chip");
  assert.ok(marker !== -1, "the P2-28 finally must carry its marker comment");
  const block = chatLayout.slice(marker, marker + 600);
  assert.ok(
    block.includes("setUsageRefreshNonce((nonce) => nonce + 1);"),
    "the finally must bump the nonce"
  );
  assert.ok(
    !block.includes("if (sendSucceeded)"),
    "the bump must not be gated on success"
  );
  assert.ok(
    !block.includes("sendSucceeded"),
    "no success flag may survive around the bump"
  );
});

test("P2-28: no success-only gate remains anywhere in the send path", () => {
  assert.ok(
    !chatLayout.includes("sendSucceeded"),
    "the sendSucceeded flag is gone — the nonce no longer depends on it"
  );
  assert.ok(
    !chatLayout.includes("only a completed answer bumps the usage nonce"),
    "the old by-design comment must be gone with the gate"
  );
});

test("P2-28: stop and failure both flow through the same finally", () => {
  // The stop branch (AbortError / request.stopped) and the failure
  // branch (no text -> retry affordance) return from the same
  // try/catch whose finally holds the bump — so both refresh the
  // chip without any extra call site.
  assert.ok(
    chatLayout.includes('error.name === "AbortError"'),
    "the stop branch must exist in the send path"
  );
  assert.ok(
    chatLayout.includes("EMPTY_COMPLETION_RETRY_TEXT"),
    "the failure branch must exist in the send path"
  );
  const stopAt = chatLayout.indexOf('error.name === "AbortError"');
  // The failure branch's commit, not the const definition at the top
  // of the file — search forward from the stop branch.
  const failAt = chatLayout.indexOf(
    "commitStreaming(EMPTY_COMPLETION_RETRY_TEXT",
    stopAt
  );
  assert.ok(failAt !== -1, "the failure branch must commit the retry text");
  const bumpAt = chatLayout.indexOf(
    "setUsageRefreshNonce((nonce) => nonce + 1);"
  );
  assert.ok(
    bumpAt > stopAt && bumpAt > failAt,
    "the bump must sit in the finally after both the stop and failure branches"
  );
});

test("P2-28: the nonce state comment states every-completion semantics", () => {
  const stateAt = chatLayout.indexOf(
    "const [usageRefreshNonce, setUsageRefreshNonce]"
  );
  assert.ok(stateAt !== -1, "ChatLayout must own the refresh nonce");
  const comment = chatLayout.slice(stateAt - 600, stateAt);
  assert.ok(
    comment.includes("P2-28"),
    "the nonce comment must record the P2-28 change"
  );
  assert.ok(
    /success, stop,\s*\n?\s*\/\/ or failure/.test(comment),
    "the nonce comment must say the bump covers success, stop, and failure"
  );
});
