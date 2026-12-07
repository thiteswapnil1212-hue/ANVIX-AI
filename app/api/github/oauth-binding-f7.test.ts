import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P2-1 (2026-12-07, audit: GitHub OAuth callback not bound to the
// ANVIX user; sign-out token clear best-effort only): the OAuth
// start signs the state for the signed-in caller, the callback
// verifies that signature, the panel starts the flow with an authed
// fetch (a plain navigation carries no ANVIX identity), and sign-out
// retries the disconnect once. No jsdom in this suite, so — like the
// F6 rate-limit coverage test — these pin the mechanism the live
// check verifies, so a later edit cannot silently drop the binding.
const authRoute = readFileSync(
  new URL("./auth/route.ts", import.meta.url),
  "utf8"
);
const callbackRoute = readFileSync(
  new URL("./callback/route.ts", import.meta.url),
  "utf8"
);
const panel = readFileSync(
  new URL("../../../components/github/GitHubPanel.tsx", import.meta.url),
  "utf8"
);
const authProvider = readFileSync(
  new URL("../../../components/auth/AuthProvider.tsx", import.meta.url),
  "utf8"
);

test("A-P2-1: the OAuth start requires the caller and signs state for them", () => {
  // Caller first, before any signing or client-config check.
  assert.ok(
    authRoute.indexOf("getAuthedCaller(") !== -1,
    "the auth route must resolve the ANVIX caller"
  );
  assert.ok(
    authRoute.indexOf("getAuthedCaller(") <
      authRoute.indexOf("signGitHubOAuthState("),
    "the caller must be resolved before the state is signed"
  );
  assert.ok(
    authRoute.includes("signGitHubOAuthState(caller.userId)"),
    "the state must be signed for the caller's user id"
  );
  assert.ok(
    authRoute.includes('{ error: "Sign in to connect GitHub." }'),
    "a signed-out caller gets a 401, never an unsigned state"
  );
  // JSON contract: the panel fetches and navigates, the route does
  // not redirect (a plain navigation carries no Bearer token).
  assert.ok(
    authRoute.includes("authorizeUrl"),
    "the start returns the authorize URL as JSON"
  );
  assert.ok(
    !authRoute.includes("NextResponse.redirect("),
    "the start must not redirect — the panel navigates to the URL"
  );
});

test("A-P2-1: the callback verifies the signed state, not just the cookie", () => {
  assert.ok(
    callbackRoute.includes("verifyGitHubOAuthState(state)"),
    "the callback must verify the state's HMAC signature"
  );
  const verifyAt = callbackRoute.indexOf("verifyGitHubOAuthState(state)");
  const mismatchAt = callbackRoute.indexOf(
    'reason: "state_mismatch"',
    verifyAt
  );
  assert.ok(
    verifyAt !== -1 && mismatchAt !== -1 && mismatchAt > verifyAt,
    "an unverifiable state must redirect with state_mismatch"
  );
  // The cookie check stays (browser binding) alongside the signature
  // (user binding).
  assert.ok(
    callbackRoute.includes("state !== expectedState"),
    "the state-cookie equality check must stay"
  );
});

test("A-P2-1: the panel starts OAuth with an authed fetch, not a plain link", () => {
  assert.ok(
    panel.includes('fetch("/api/github/auth"'),
    "the panel must fetch the OAuth start"
  );
  assert.ok(
    panel.includes("getAuthHeaders()"),
    "the start fetch must carry the caller's Bearer token"
  );
  assert.ok(
    panel.includes("window.location.assign(data.authorizeUrl)"),
    "the panel navigates to the authorize URL the route returns"
  );
  assert.ok(
    !panel.includes('href="/api/github/auth"'),
    "no plain link to the OAuth start may remain — it carries no ANVIX identity"
  );
});

test("A-P2-1: sign-out retries the GitHub disconnect once on failure", () => {
  assert.ok(
    authProvider.includes('fetch("/api/github/disconnect"'),
    "sign-out must clear the GitHub token via the disconnect route"
  );
  const disconnectAt = authProvider.indexOf(
    'fetch("/api/github/disconnect"'
  );
  assert.ok(disconnectAt !== -1);
  const before = authProvider.slice(
    Math.max(0, disconnectAt - 200),
    disconnectAt
  );
  assert.ok(
    before.includes("attempt < 2"),
    "the disconnect fetch must sit in a loop that runs up to two attempts"
  );
  const after = authProvider.slice(disconnectAt, disconnectAt + 400);
  assert.ok(
    after.includes("response.ok"),
    "a non-2xx disconnect must count as a failure worth retrying"
  );
});
