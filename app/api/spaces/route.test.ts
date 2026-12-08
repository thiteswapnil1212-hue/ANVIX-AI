import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Spaces route coverage (I-36): /api/spaces was the other named
// route with no test file at all.
//
// No jsdom in this suite and the route is not importable under
// node --experimental-strip-types (extensionless "@/" imports), so —
// like the chat route test — these pin the wiring in source: the
// order the guards run in, the caps, and the shape the clients
// (spaces-api.ts, ChatLayout) depend on. Live behaviour (create /
// list / count a Space as a signed-in user) is the parent's
// browser task after push + deploy.
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

function handlerBody(source: string, method: string): string {
  const start = source.indexOf(`export async function ${method}(request: Request) {`);
  assert.ok(start !== -1, `the ${method} handler must exist`);
  const next = source.indexOf("export async function", start + 10);
  return next === -1 ? source.slice(start) : source.slice(start, next);
}

test("spaces GET requires sign-in and returns spaces + memberships", () => {
  const body = handlerBody(route, "GET");
  assert.ok(
    body.includes("getAuthedCaller(request)"),
    "GET must resolve the caller"
  );
  assert.ok(
    body.includes('spacesError(401, "Sign in to use Spaces.")'),
    "an unsigned GET must 401"
  );
  assert.ok(
    body.includes(".order(\"updated_at\", { ascending: false })"),
    "spaces must list newest-updated first"
  );
  assert.ok(
    body.includes("spaces: (spaces as SpaceRow[]).map((space) =>"),
    "GET must return the mapped spaces"
  );
  assert.ok(
    body.includes("memberships,"),
    "GET must return the membership list ChatLayout filters on"
  );
});

test("spaces POST is rate-limited before auth", () => {
  const body = handlerBody(route, "POST");
  assert.ok(
    body.includes('enforceRateLimit(request, "spaces", 10, 60_000)'),
    "POST must enforce a 10/min spaces limit"
  );
  const limitAt = body.indexOf('"spaces", 10, 60_000');
  const authAt = body.indexOf("getAuthedCaller(request)");
  assert.ok(limitAt !== -1 && authAt !== -1, "both calls must exist");
  assert.ok(
    limitAt < authAt,
    "the limiter must run before the auth check"
  );
});

test("spaces POST validates name/instructions and caps at 20", () => {
  const body = handlerBody(route, "POST");
  assert.ok(
    body.includes('spacesError(400, "Give the Space a name.")'),
    "an empty name must 400"
  );
  assert.ok(
    body.includes("MAX_SPACE_NAME_LENGTH"),
    "the name length cap must be enforced"
  );
  assert.ok(
    body.includes("MAX_SPACE_INSTRUCTIONS_LENGTH"),
    "the instructions length cap must be enforced"
  );
  assert.ok(
    route.includes("const MAX_SPACES_PER_USER = 20;"),
    "the per-user cap must be 20"
  );
  assert.ok(
    body.includes("You can have ${MAX_SPACES_PER_USER} Spaces."),
    "a 21st Space must 400 with the cap message"
  );
  assert.ok(
    body.includes("status: 201"),
    "a created Space must return 201"
  );
});

test("spaces shape keeps instructions, never null", () => {
  // spaceRowToSpace is what spaces-api.ts and ChatLayout render —
  // instructions must arrive as "" when unset, never null, or the
  // sidebar's edit form would show "null".
  assert.ok(
    route.includes('instructions: row.instructions ?? "",'),
    "instructions must default to an empty string"
  );
  assert.ok(
    route.includes("conversationCount,"),
    "each Space must carry its conversation count"
  );
});
