import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P1-5 (2026-12-07, audit: Compare consumed a daily-cap unit before
// learning the caller has no OpenRouter key — five key-less attempts
// exhausted the day's 5 compares with zero answers served): the
// no-key 400 must come BEFORE enforceDailyCap, so the cap is consumed
// only when a comparison can actually run. No jsdom in this suite,
// so these tests pin the ordering the live check verifies.
const compareRoute = readFileSync(
  new URL("./route.ts", import.meta.url),
  "utf8"
);

// The enforceDailyCap CALL (not the import line, which has no paren).
const capAt = compareRoute.indexOf("enforceDailyCap(");
const noKeyAt = compareRoute.indexOf("if (!openRouterKey)");

test("A-P1-5: the no-key 400 comes before the daily-cap check", () => {
  assert.ok(capAt !== -1, "route must still call enforceDailyCap");
  assert.ok(noKeyAt !== -1, "route must still check for a key");
  assert.ok(
    noKeyAt < capAt,
    "the !openRouterKey 400 must run before enforceDailyCap consumes a unit"
  );
  const between = compareRoute.slice(noKeyAt, capAt);
  assert.ok(
    between.includes("needsKey: true") && between.includes("status: 400"),
    "the no-key block between the check and the cap must be the 400 with needsKey: true"
  );
});

test("A-P1-5: body parse and prompt validation also run before the cap", () => {
  // A key-less request is invalid JSON or an invalid prompt just as
  // often as it is key-less — none of the cheap rejections may burn
  // a daily-cap unit.
  assert.ok(
    compareRoute.indexOf("await request.json()") < capAt,
    "body parse must run before enforceDailyCap"
  );
  assert.ok(
    compareRoute.indexOf("validateComparePrompt(body.prompt)") < capAt,
    "prompt validation must run before enforceDailyCap"
  );
});
