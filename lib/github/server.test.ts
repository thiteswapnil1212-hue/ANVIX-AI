import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeGitHubTokenCookie,
  encodeGitHubTokenCookie,
  getGitHubTokenFromRequest,
  githubTokenCookieClearHeaders,
  GITHUB_TOKEN_COOKIE,
  GITHUB_TOKEN_COOKIE_PATH,
} from "./server.ts";

// Audit 2026-12-31 H2 + security M2: the GitHub token cookie must be
// scoped so /api/chat and /api/mcp/connections receive it, and bound
// to the ANVIX user who connected GitHub.

const KEY = "test-github-client-secret-0123456789";

test("token cookie path covers chat and MCP routes, not just /api/github", () => {
  assert.equal(GITHUB_TOKEN_COOKIE_PATH, "/api");
  for (const route of ["/api/github/status", "/api/chat", "/api/mcp/connections"]) {
    assert.ok(
      route === GITHUB_TOKEN_COOKIE_PATH ||
        route.startsWith(`${GITHUB_TOKEN_COOKIE_PATH}/`),
      `${route} must receive the cookie`
    );
  }
});

test("bound cookie round-trips only for its owner", () => {
  const cookie = encodeGitHubTokenCookie("user-a", "gho_secret-token", KEY);
  assert.ok(cookie);
  assert.ok(!cookie.includes("gho_secret-token"));
  assert.equal(decodeGitHubTokenCookie(cookie, "user-a", KEY), "gho_secret-token");
  // Shared browser: a second ANVIX account inherits nothing.
  assert.equal(decodeGitHubTokenCookie(cookie, "user-b", KEY), null);
  // No verified caller id: fail closed.
  assert.equal(decodeGitHubTokenCookie(cookie, null, KEY), null);
  assert.equal(decodeGitHubTokenCookie(cookie, undefined, KEY), null);
  assert.equal(decodeGitHubTokenCookie(cookie, "", KEY), null);
});

test("legacy plain-token and tampered cookies are rejected", () => {
  // Pre-binding cookies held the raw token; they must not be honoured.
  assert.equal(decodeGitHubTokenCookie("gho_secret-token", "user-a", KEY), null);
  const cookie = encodeGitHubTokenCookie("user-a", "gho_secret-token", KEY);
  assert.ok(cookie);
  assert.equal(decodeGitHubTokenCookie(`${cookie}x`, "user-a", KEY), null);
  const parts = cookie.split(".");
  parts[1] = Buffer.from("user-b", "utf8").toString("base64url");
  assert.equal(decodeGitHubTokenCookie(parts.join("."), "user-b", KEY), null);
  assert.equal(decodeGitHubTokenCookie(cookie, "user-a", "other-key"), null);
  assert.equal(decodeGitHubTokenCookie(cookie, "user-a", null), null);
  assert.equal(encodeGitHubTokenCookie("user-a", "tok", null), null);
});

test("getGitHubTokenFromRequest requires the caller's user id", () => {
  const cookie = encodeGitHubTokenCookie("user-a", "gho_secret-token", KEY);
  const prev = process.env.GITHUB_OAUTH_CLIENT_SECRET;
  process.env.GITHUB_OAUTH_CLIENT_SECRET = KEY;
  try {
    const req = new Request("https://example.com/api/chat", {
      headers: { cookie: `${GITHUB_TOKEN_COOKIE}=${cookie}` },
    });
    assert.equal(getGitHubTokenFromRequest(req, "user-a"), "gho_secret-token");
    assert.equal(getGitHubTokenFromRequest(req, "user-b"), null);
    assert.equal(getGitHubTokenFromRequest(req), null);
  } finally {
    if (prev === undefined) delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
    else process.env.GITHUB_OAUTH_CLIENT_SECRET = prev;
  }
});

test("clear headers cover both the new and legacy cookie paths", () => {
  const headers = githubTokenCookieClearHeaders(true);
  assert.equal(headers.length, 2);
  assert.ok(headers.some((h) => h.includes("Path=/api;")));
  assert.ok(headers.some((h) => h.includes("Path=/api/github;")));
  for (const h of headers) {
    assert.ok(h.includes("Max-Age=0"));
    assert.ok(h.includes("HttpOnly"));
    assert.ok(h.includes("SameSite=Lax"));
    assert.ok(h.includes("Secure"));
  }
  assert.ok(
    githubTokenCookieClearHeaders(false).every((h) => !h.includes("Secure"))
  );
});
