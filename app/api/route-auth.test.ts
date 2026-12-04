import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-38: no app/api/* route handler is tested end-to-end. This file
// pins the fail-closed auth gate of the three routes the audit names
// — /api/chat, /api/account, /api/tasks/run — plus one structural
// happy-path pin per route.
//
// Honest limit (same as the P1-13 webhook test): this suite has no
// bundler or jsdom, and route modules are not importable under
// `node --experimental-strip-types` (extensionless `./...` imports
// plus the `@/...` alias), so — like the P0b/P3/P5/P6 tests — these
// pin the gate in source; a live unauthenticated request is the real
// proof (no token -> 401 on chat/account; no/wrong CRON_SECRET -> 503
// on tasks/run, with nothing run).
//
// NOTE on /api/tasks/run: the brief says "unauthenticated -> 401",
// but the route is NOT a Bearer-auth route — it is gated by the
// CRON_SECRET shared secret and answers 503 (not 401) when the
// secret is missing or wrong, deliberately, so a wrong secret does
// not reveal whether the route exists for a different reason. The
// test below pins the real 503 behaviour; the 401 expectation in the
// brief is wrong for this route.

function read(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

function handlerBody(source: string, method: "POST" | "DELETE"): string {
  const start = source.indexOf(`export async function ${method}(`);
  assert.ok(start !== -1, `${method} handler must exist`);
  return source.slice(start);
}

test("P2-38: POST /api/chat fails closed before reading the body", () => {
  const route = read("./chat/route.ts");
  const body = handlerBody(route, "POST");
  // The auth wall is the first real gate after the rate limit: no
  // valid session, no chat, no model call.
  const authAt = body.indexOf("requireAuthedServerContext(request)");
  assert.ok(authAt !== -1, "chat must verify the caller session");
  assert.ok(
    body.indexOf("if (authed instanceof Response) return authed;") > authAt,
    "an unverified caller must be returned as-is, before any work"
  );
  assert.ok(
    authAt < body.indexOf("await request.json()"),
    "auth must run before the request body is read"
  );
  // No prompt validation, history parse, or model call sits before
  // the gate — nothing about the request is processed unauthenticated.
  assert.ok(
    authAt < body.indexOf("parseChatHistory"),
    "auth must run before history parsing"
  );
  // The gate itself answers 401 (lib/supabase/server-auth.ts).
  const gate = read("../../lib/supabase/server-auth.ts");
  assert.ok(
    gate.includes("status: 401"),
    "requireAuthedServerContext must answer 401 without a session"
  );
  assert.ok(
    gate.includes("if (!token) return null"),
    "a request with no Bearer token must fail the gate"
  );
});

test("P2-38: DELETE /api/account fails closed before reading the body", () => {
  const route = read("./account/route.ts");
  const body = handlerBody(route, "DELETE");
  const authAt = body.indexOf("getAuthedCaller(request)");
  assert.ok(authAt !== -1, "account delete must verify the caller");
  assert.ok(
    body.indexOf('accountError(401, "Sign in to delete your account.")') >
      authAt,
    "an unverified caller must get 401"
  );
  assert.ok(
    authAt < body.indexOf("await request.json()"),
    "auth must run before the confirmation body is read"
  );
  // The destructive steps all sit after the gate: nothing is
  // deleted, and no storage path is listed, without a verified user.
  for (const marker of [
    "serviceSupabase",
    'from("usage_events")',
    "listStoragePaths",
    "caller.userId",
  ]) {
    assert.ok(
      body.indexOf(marker) > authAt,
      `${marker} must sit after the auth gate`
    );
  }
  // Happy-path pin (structural): a verified caller still needs the
  // exact confirmation — a bare DELETE never deletes.
  assert.ok(
    body.includes('isValidDeleteConfirmation(confirmation)'),
    "the exact DELETE confirmation must still be checked after auth"
  );
});

test("P2-38: POST /api/tasks/run fails closed (503) without the cron secret", () => {
  const route = read("./tasks/run/route.ts");
  const body = handlerBody(route, "POST");
  const gateAt = body.indexOf("if (!isAuthorized(request))");
  assert.ok(gateAt !== -1, "tasks/run must check the cron secret first");
  const gateBlock = body.slice(gateAt, gateAt + 600);
  assert.ok(
    gateBlock.includes("status: 503"),
    "an unauthorized tasks/run call must answer 503, not 401"
  );
  assert.ok(
    gateBlock.includes("Scheduled task runner is not configured."),
    "the 503 must not reveal whether the secret is missing or wrong"
  );
  // Nothing runs before the gate: no service client, no due-task
  // query, no model call, no delivery.
  for (const marker of [
    "getServiceClient()",
    'from("scheduled_tasks")',
    "generateShortText",
    "deliverInApp",
  ]) {
    assert.ok(
      body.indexOf(marker) > gateAt,
      `${marker} must sit after the cron-secret gate`
    );
  }
  // The gate itself: no secret configured -> false; a wrong secret
  // -> false via a constant-time compare (no early true).
  const authFn = route.slice(
    route.indexOf("function isAuthorized"),
    route.indexOf("interface DueTask")
  );
  assert.ok(
    authFn.includes("if (!secret) return false;"),
    "an unconfigured CRON_SECRET must fail the gate"
  );
  assert.ok(
    authFn.includes("timingSafeEqual(a, b)"),
    "the secret compare must be constant-time"
  );
  assert.ok(
    authFn.includes('request.headers.get("x-cron-secret")'),
    "the secret must come from the x-cron-secret header, never the body"
  );
  // Happy-path pin (structural): past the gate, the next failure is
  // the missing service client (503), and only then does the route
  // read due tasks — the gate is the only auth barrier.
  const serviceAt = body.indexOf("const service = getServiceClient();");
  assert.ok(
    serviceAt > gateAt,
    "the service client must be created only after the gate"
  );
  assert.ok(
    body.indexOf('from("scheduled_tasks")') > serviceAt,
    "due tasks must be read only after the gate and the service client"
  );
});

test("P2-38: POST /api/chat still rejects an empty prompt after auth (happy-path pin)", () => {
  // Structural: an authenticated caller with no prompt gets a 400
  // before any model call — the route validates input after the gate.
  const route = read("./chat/route.ts");
  const body = handlerBody(route, "POST");
  const authAt = body.indexOf("requireAuthedServerContext(request)");
  const emptyAt = body.indexOf('{ error: "Prompt is required." }');
  assert.ok(emptyAt > authAt, "the empty-prompt 400 must sit after auth");
  assert.ok(
    body.indexOf("status: 400") > authAt,
    "the 400 must be returned, not thrown"
  );
});
