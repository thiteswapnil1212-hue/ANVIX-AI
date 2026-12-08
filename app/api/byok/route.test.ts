import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// BYOK status-read throttle (F6 residual, I2): GET /api/byok had no
// limiter — only POST did — so the cheap status read could be
// hammered without bound.
//
// No jsdom in this suite and the route is not importable under
// node --experimental-strip-types (extensionless "@/" imports), so —
// like the RAG documents route test — these pin the wiring in
// source. The live proof (hammering GET returns 429 while a single
// Settings load still returns the status) is the parent's browser
// task after push + deploy.
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
const userKeys = readFileSync(
  new URL("../user-keys/route.ts", import.meta.url),
  "utf8"
);

function getBody(source: string): string {
  const start = source.indexOf("export async function GET(request: Request) {");
  assert.ok(start !== -1, "the GET handler must exist");
  const end = source.indexOf("export async function POST", start);
  assert.ok(end !== -1, "the POST handler must follow GET");
  return source.slice(start, end);
}

test("BYOK GET is throttled before auth", () => {
  const body = getBody(route);
  assert.ok(
    body.includes(
      'enforceRateLimit(request, "byok-status", 30, 60_000)'
    ),
    "GET must enforce a 30/min byok-status limit"
  );
  const limitAt = body.indexOf("byok-status");
  const authAt = body.indexOf("requireUserId(request)");
  assert.ok(limitAt !== -1 && authAt !== -1, "both calls must exist");
  assert.ok(
    limitAt < authAt,
    "the limiter must run before auth, so unauthenticated hammering is absorbed by the IP bucket, not the DB read"
  );
});

test("BYOK GET throttle matches the read-route precedent", () => {
  // 30/min is the GET /api/usage limit — generous for a status
  // read Settings loads once per visit, strict enough to stop a
  // script. It must not be the POST verify limit (10/hour), which
  // would break legit Settings loads.
  const body = getBody(route);
  assert.ok(
    !body.includes('"byok-verify"'),
    "GET must not reuse POST's 10/hour verify bucket"
  );
  assert.ok(
    route.includes(
      'enforceRateLimit(request, "byok-verify", 10, 3_600_000)'
    ),
    "POST must keep its own 10/hour verify limiter"
  );
});

test("BYOK GET throttle also covers /api/user-keys", () => {
  // user-keys is a pure re-export of the byok handlers — one
  // implementation, so the throttle cannot drift between paths.
  assert.ok(
    userKeys.includes('export { DELETE, GET, POST } from "../byok/route";'),
    "/api/user-keys must re-export GET from the byok route"
  );
});
