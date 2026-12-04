import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-31: the GitHub import route returned the raw upstream (GitHub)
// `error.message` in its 502 response. The upstream text must be
// logged server-side only — the client gets a generic message.
//
// No jsdom in this suite, so — like the P1-13 webhook test — this
// pins the mechanism in source; the live check verifies the
// behaviour (a failing import returns the generic message).
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("P2-31: GitHub import failure logs the upstream error and returns a generic message", () => {
  const catchAt = route.indexOf("} catch (error) {");
  assert.ok(catchAt !== -1, "the handler must have a catch block");
  const block = route.slice(catchAt, catchAt + 500);
  assert.ok(
    block.includes(
      'console.error("[ANVIX GITHUB IMPORT] Import failed:", error);'
    ),
    "the upstream error must be logged server-side"
  );
  assert.ok(
    block.includes('message: "Could not import the repo."'),
    "the client must get a generic message"
  );
  assert.ok(
    !block.includes("error.message"),
    "the raw upstream message must never reach the response"
  );
  assert.ok(
    block.includes("{ status: 502 }"),
    "an upstream GitHub failure stays a 502 — only the message changed"
  );
});
