import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P2-5: public-API (/api/v1/chat) usage was invisible in the
// owner's meters, and its "daily" cap is a rolling 24 h window, not
// a calendar day — while the 429 copy said "resets tomorrow".
//
// Route modules are not importable under
// `node --experimental-strip-types` (extensionless imports plus the
// `@/...` alias), so — like the P1-13 webhook test — these pin the
// behaviour in source; the live check verifies it (a v1 call moves
// the owner's chat meter; the 429 copy reads honestly).
function read(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

test("A-P2-5: /api/v1/chat records usage into the owner's meter", () => {
  const route = read("./v1/chat/route.ts");
  const recordAt = route.indexOf('recordUsage("chat", `user:${verified.userId}`)');
  assert.ok(
    recordAt !== -1,
    "v1/chat must recordUsage('chat') under the key owner's user id"
  );
  // Attempts semantic (A-P2-4): after validation + key resolution,
  // before the model call — not after success.
  assert.ok(
    route.indexOf("if (!prompt)") < recordAt,
    "v1/chat must validate the prompt before recording"
  );
  assert.ok(
    route.indexOf("new GoogleGenerativeAI(apiKey)") > recordAt,
    "v1/chat must record before the model call"
  );
  assert.ok(
    route.indexOf("flushUsageInBackground(request)") > recordAt,
    "the recorded usage must be flushed like the first-party routes"
  );
});

test("A-P2-5: v1 daily-cap 429s no longer claim a midnight reset", () => {
  const route = read("./v1/chat/route.ts");
  assert.ok(
    !route.includes("resets tomorrow") &&
      !route.includes("Try again tomorrow"),
    "no v1 429 may claim the cap resets tomorrow"
  );
  assert.ok(
    route.includes("resets 24 hours after your first request"),
    "the per-key 429 must say the window resets 24 hours after the first request"
  );
  assert.ok(
    route.includes("resets 24 hours after the first request in the window"),
    "the global-ceiling 429 must say the same for its window"
  );
  assert.ok(
    route.includes("rolling 24-hour window"),
    "the header must document that the cap is a rolling window, not a UTC day"
  );
});
