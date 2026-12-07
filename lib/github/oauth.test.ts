import test from "node:test";
import assert from "node:assert/strict";
import {
  GITHUB_OAUTH_STATE_TTL_MS,
  signGitHubOAuthState,
  verifyGitHubOAuthState,
} from "./oauth.ts";

const KEY = "test-github-client-secret-0123456789";
const OTHER_KEY = "test-github-client-secret-9876543210";

test("signGitHubOAuthState round-trips the user id inside the TTL", () => {
  const now = 1_700_000_000_000;
  const state = signGitHubOAuthState("user-42", KEY, now);
  assert.equal(verifyGitHubOAuthState(state, KEY, now + 60_000), "user-42");
  // The client secret must never appear in the browser-facing state.
  assert.ok(!state.includes(KEY));
  // Two signs differ (random nonce) but both verify.
  const again = signGitHubOAuthState("user-42", KEY, now);
  assert.notEqual(again, state);
  assert.equal(verifyGitHubOAuthState(again, KEY, now + 60_000), "user-42");
});

test("verifyGitHubOAuthState rejects expired, tampered, and foreign states", () => {
  const now = 1_700_000_000_000;
  const state = signGitHubOAuthState("user-42", KEY, now);
  // Expired (TTL is 10 minutes).
  assert.equal(
    verifyGitHubOAuthState(state, KEY, now + GITHUB_OAUTH_STATE_TTL_MS + 1),
    null
  );
  // Tampered payload or signature.
  assert.equal(verifyGitHubOAuthState(`${state}x`, KEY, now), null);
  const dot = state.lastIndexOf(".");
  const flipped = `${state.slice(0, 5)}A${state.slice(6)}`;
  assert.equal(verifyGitHubOAuthState(flipped, KEY, now), null);
  assert.ok(dot > 0);
  // Signed under a different secret (e.g. rotated OAuth App secret).
  assert.equal(verifyGitHubOAuthState(state, OTHER_KEY, now), null);
  // Garbage and empty states.
  assert.equal(verifyGitHubOAuthState("garbage", KEY, now), null);
  assert.equal(verifyGitHubOAuthState("", KEY, now), null);
});

test("sign/verify fail closed without a client secret", () => {
  assert.throws(
    () => signGitHubOAuthState("user-42", null),
    /GITHUB_OAUTH_CLIENT_SECRET/
  );
  const now = 1_700_000_000_000;
  const state = signGitHubOAuthState("user-42", KEY, now);
  assert.equal(verifyGitHubOAuthState(state, null, now), null);
  assert.equal(verifyGitHubOAuthState(state, "", now), null);
});
