import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-31: the MCP route returned the raw upstream `error.message` in
// its 500 response. The upstream text must be logged server-side
// only — the client gets a generic message.
//
// No jsdom in this suite, so — like the P1-13 webhook test — this
// pins the mechanism in source; the live check verifies the
// behaviour (a failing MCP call returns the generic message).
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("P2-31: MCP failure logs the upstream error and returns a generic message", () => {
  const catchAt = route.indexOf("} catch (error) {");
  assert.ok(catchAt !== -1, "the POST handler must have a catch block");
  const block = route.slice(catchAt, catchAt + 500);
  assert.ok(
    block.includes('console.error("[ANVIX MCP] Request failed:", error);'),
    "the upstream error must be logged server-side"
  );
  assert.ok(
    block.includes('"MCP request failed. Please try again."'),
    "the client must get a generic message"
  );
  assert.ok(
    !block.includes("error.message"),
    "the raw upstream message must never reach the response"
  );
  assert.ok(
    block.includes("{ status: 500 }"),
    "a transport failure stays a 500 — only the message changed"
  );
});
