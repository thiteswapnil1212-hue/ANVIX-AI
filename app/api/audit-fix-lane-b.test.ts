import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashUserId, logApiError } from "./_lib/structured-log.ts";
import { validateSandboxProject } from "../../lib/sandbox/validation.ts";

// Audit 2026-12-31 Lane B (API routes). Route handlers import "@/..."
// aliases that the node test runner cannot resolve, so handler-level
// behaviour is pinned by mechanism (cap values, check ordering) here
// and exercised for real in the lib tests (github/server.test.ts,
// google/oauth.test.ts, google/connections.test.ts). The pure
// helpers below are tested by behaviour.

const apiDir = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(apiDir, rel), "utf8");

test("structured log hashes the user id and never prints it raw", () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => lines.push(args.join(" "));
  try {
    logApiError("memory/extract", "user-secret-id-123", "store-failed", {
      code: "23503",
      message: "insert failed",
    });
  } finally {
    console.error = original;
  }
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.route, "memory/extract");
  assert.equal(parsed.user, hashUserId("user-secret-id-123"));
  assert.ok(!lines[0].includes("user-secret-id-123"));
  assert.equal(parsed.error.code, "23503");
  assert.equal(hashUserId(null), "anon");
});

test("sandbox create payload caps reject oversized projects (behaviour)", () => {
  const file = (i: number, content = "x") => ({
    path: `src/file-${i}.ts`,
    content,
    language: "typescript",
  });
  const base = { name: "app", framework: "nextjs" };
  assert.equal(
    validateSandboxProject({ ...base, files: [file(0)] }).ok,
    true
  );
  assert.equal(
    validateSandboxProject({
      ...base,
      files: Array.from({ length: 201 }, (_, i) => file(i)),
    }).ok,
    false
  );
  assert.equal(
    validateSandboxProject({
      ...base,
      files: [file(0, "x".repeat(1024 * 1024 + 1))],
    }).ok,
    false
  );
});

test("H1: agent/generate/calendar-ask cap prompts before the model call", () => {
  const agent = read("agent/route.ts");
  assert.ok(agent.includes("const MAX_PROMPT_LENGTH = 20000;"));
  assert.ok(
    agent.indexOf("body.prompt.trim().length > MAX_PROMPT_LENGTH") <
      agent.indexOf("runAgentService({")
  );
  const generate = read("generate/route.ts");
  assert.ok(generate.includes("const MAX_PROMPT_LENGTH = 20000;"));
  assert.ok(
    generate.indexOf("prompt.length > MAX_PROMPT_LENGTH") <
      generate.indexOf("recordUsage(")
  );
  const ask = read("calendar/ask/route.ts");
  assert.ok(ask.includes("const MAX_QUESTION_LENGTH = 2000;"));
  assert.ok(
    ask.indexOf("question.length > MAX_QUESTION_LENGTH") <
      ask.indexOf("runCalendarAsk(")
  );
});

test("M1: both agent routes cap the project payload", () => {
  for (const rel of ["agent/route.ts", "agent/stream/route.ts"]) {
    const source = read(rel);
    for (const cap of [
      "MAX_PROJECT_FILES = 200",
      "MAX_PROJECT_FILE_CONTENT_LENGTH = 200_000",
      "MAX_PROJECT_TOTAL_CONTENT_LENGTH = 1_000_000",
    ]) {
      assert.ok(source.includes(cap), `${rel} must define ${cap}`);
    }
    assert.ok(source.includes("totalContentLength > MAX_PROJECT_TOTAL_CONTENT_LENGTH"));
  }
});

test("H2/M2: GitHub cookie is /api-scoped and user-bound at every owned call site", () => {
  const callback = read("github/callback/route.ts");
  assert.ok(callback.includes("encodeGitHubTokenCookie("));
  assert.ok(callback.includes("path: GITHUB_TOKEN_COOKIE_PATH"));
  assert.ok(!callback.includes('path: "/api/github",\n      maxAge: GITHUB_TOKEN_MAX_AGE_SECONDS'));
  for (const rel of [
    "github/status/route.ts",
    "github/export/route.ts",
    "github/import/route.ts",
    "github/repos/route.ts",
  ]) {
    assert.ok(
      read(rel).includes("getGitHubTokenFromRequest(req, authed.userId)"),
      `${rel} must pass the verified user id`
    );
  }
});

test("M2/D2: Google callback rate-limits and checks the nonce cookie", () => {
  const callback = read("integrations/google/callback/route.ts");
  assert.ok(callback.includes('"google-callback",\n    10,\n    3_600_000'));
  assert.ok(callback.includes("verifyOAuthStateWithNonce(state)"));
  assert.ok(callback.includes("oauthNonceMatches(readNonceCookie(request), verified.nonce)"));
  // Nonce check happens before the code exchange.
  assert.ok(
    callback.indexOf("oauthNonceMatches") <
      callback.indexOf("exchangeAuthCode(")
  );
  const auth = read("integrations/google/auth/route.ts");
  assert.ok(auth.includes("createOAuthState(caller.userId)"));
  assert.ok(auth.includes("GOOGLE_OAUTH_NONCE_COOKIE, created.nonce"));
  assert.ok(auth.includes("httpOnly: true"));
});

test("M3: memory extract validates source chat ownership and errors honestly", () => {
  const source = read("memory/extract/route.ts");
  assert.ok(source.includes('.from("conversations")'));
  assert.ok(source.includes('.eq("user_id", authed.userId)'));
  assert.ok(source.includes("source_chat_id: conversationId"));
  // Failures are non-200 now, not silent {extracted:0} 200s.
  assert.ok(source.includes('skipped: "unavailable",'));
  assert.ok(source.includes("{ status: 503 }"));
  assert.ok(source.includes("{ status: 502 }"));
  // cap/no-new-facts stay honest 200 no-ops; failure skips must not.
  assert.ok(!source.includes('skipped: "unavailable" }'));
  assert.ok(!source.includes('skipped: "model-error" }'));
  assert.ok(!source.includes('skipped: "no-key" }'));
});

test("M4: sandbox actions check ownership before touching the manager", () => {
  const source = read("sandbox/route.ts");
  assert.ok(source.includes("sandboxOwners.set(result.sandboxId, authed.userId)"));
  // Native manager owner binding: create + every action carry the
  // verified user id (route owner map is belt-and-braces on top).
  assert.ok(source.includes("validation.project,\n          authed.userId"));
  for (const action of ["getStatus", "stop", "destroy"]) {
    const checkAt = source.lastIndexOf(
      "ownsSandbox(id, authed.userId)",
      source.indexOf(`sandboxManager.${action}(id, authed.userId)`)
    );
    assert.ok(checkAt !== -1, `${action} must be ownership-checked first`);
  }
  assert.ok(source.includes("validateSandboxProject(body.project)"));
});

test("M5: BYOK DELETE and authed GETs are rate-limited", () => {
  assert.ok(read("byok/route.ts").includes('"byok-delete", 10, 60_000'));
  const gets: Array<[string, string]> = [
    ["rag/documents/route.ts", '"rag-documents-list", 30, 60_000'],
    ["research/route.ts", '"research-list", 30, 60_000'],
    ["research/[id]/route.ts", '"research-get", 60, 60_000'],
    ["spaces/route.ts", '"spaces-list", 30, 60_000'],
    ["tasks/route.ts", '"tasks-list", 30, 60_000'],
    ["v1/keys/route.ts", '"api-keys-list", 30, 60_000'],
  ];
  for (const [rel, scope] of gets) {
    assert.ok(read(rel).includes(scope), `${rel} must limit ${scope}`);
  }
});

test("L1/L3/L4/L5: telegram timing-safe, calendar caps, spaces DELETE, v1 order", () => {
  const telegram = read("telegram/webhook/route.ts");
  assert.ok(telegram.includes("timingSafeEqual(headerBuf, secretBuf)"));
  assert.ok(!telegram.includes("header !== secret"));

  const events = read("calendar/events/route.ts");
  assert.ok(events.includes("MAX_SUMMARY_LENGTH = 500"));
  assert.ok(events.includes("MAX_DESCRIPTION_LENGTH = 5000"));
  assert.ok(events.includes("MAX_RANGE_MS"));

  const spaces = read("spaces/[id]/conversations/route.ts");
  assert.ok(spaces.includes("removed: (removedRows?.length ?? 0) > 0"));
  assert.ok(!spaces.includes("return NextResponse.json({ removed: true });"));

  const v1 = read("v1/chat/route.ts");
  assert.ok(
    v1.indexOf("prompt.length > MAX_PROMPT_CHARS") <
      v1.indexOf("`apikey:${verified.keyId}:day`"),
    "daily cap must be consumed after prompt validation"
  );
  assert.ok(
    v1.indexOf("prompt.length > MAX_PROMPT_CHARS") <
      v1.indexOf('"public-api:global:day"'),
    "global cap must be consumed after prompt validation"
  );
});

test("share read verifies resource ownership before serving content", () => {
  const source = read("share/[token]/route.ts");
  assert.ok(source.includes('.eq("user_id", share.owner_id)'));
  assert.ok(
    source.indexOf('.eq("user_id", share.owner_id)') <
      source.indexOf("loadSharedChat(serviceSupabase, share)")
  );
});

test("L2: no env-var or migration names in client error messages", () => {
  const files = [
    "github/auth/route.ts",
    "integrations/google/auth/route.ts",
    "byok/route.ts",
    "notifications/email/send/route.ts",
    "notifications/telegram/link-code/route.ts",
    "notifications/telegram/send-test/route.ts",
    "push/send/route.ts",
    "push/subscribe/route.ts",
    "push/unsubscribe/route.ts",
    "share/[token]/route.ts",
  ];
  const leak =
    /"(?:[^"]*)(?:RESEND_API_KEY|TELEGRAM_BOT_TOKEN|VAPID_(?:PUBLIC|PRIVATE)_KEY|GITHUB_OAUTH_CLIENT_(?:ID|SECRET) missing|GOOGLE_OAUTH_CLIENT_(?:ID|SECRET)|GOOGLE_TOKEN_ENCRYPTION_KEY|migrations\/\d|migration \d{4}_)[^"]*"/;
  for (const rel of files) {
    // Strip comments: internal names belong in code comments/logs,
    // just never in a string sent to the client.
    const code = read(rel)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    assert.ok(!leak.test(code), `${rel} leaks internal names to clients`);
  }
});
