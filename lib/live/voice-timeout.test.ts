import test from "node:test";
import assert from "node:assert/strict";

import {
  LIVE_CONNECT_TIMEOUT_MS,
  LIVE_TOKEN_TIMEOUT_MS,
  withTimeout,
} from "./voice-timeout.ts";

test("F1: Live timeouts fit inside the 60s token start window", () => {
  assert.equal(LIVE_CONNECT_TIMEOUT_MS, 20_000);
  assert.equal(LIVE_TOKEN_TIMEOUT_MS, 15_000);
  // Primary + one fallback connect attempt must fit in 60s.
  assert.ok(LIVE_CONNECT_TIMEOUT_MS * 2 < 60_000);
});

test("F1: withTimeout passes a fast promise through untouched", async () => {
  assert.equal(
    await withTimeout(Promise.resolve("ok"), 50, "timed out"),
    "ok"
  );
});

test("F1: withTimeout rejects with the given message when the timer wins", async () => {
  const never = new Promise<string>(() => {});
  await assert.rejects(
    withTimeout(never, 10, "Voice connect timed out."),
    (error: unknown) =>
      error instanceof Error && error.message === "Voice connect timed out."
  );
});

test("F1: withTimeout keeps the promise's own rejection when it loses the race", async () => {
  const failing = Promise.reject(new Error("original failure"));
  await assert.rejects(
    withTimeout(failing, 50, "Voice connect timed out."),
    (error: unknown) =>
      error instanceof Error && error.message === "original failure"
  );
});
