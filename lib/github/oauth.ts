import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * GitHub OAuth state, HMAC-signed and bound to the ANVIX user id
 * (A-P2-1, audit 2026-12-07) — the same shape as Google's
 * (`lib/google/oauth.ts:82-123`: HMAC-signed `{ userId, nonce, exp }`).
 *
 * The callback used to compare `state` only against the random value
 * in the `anvix_github_oauth_state` cookie, then set the repo-scope
 * token cookie with no ANVIX caller check: the flow was bound to a
 * browser, not to a user. The auth route now signs the state for the
 * signed-in caller and the callback verifies the signature, so a
 * state minted for one user cannot redeem a token into another
 * user's browser session. The state cookie stays as well (browser
 * binding, as before) — both checks must pass.
 *
 * Key: the GitHub OAuth client secret (`GITHUB_OAUTH_CLIENT_SECRET`)
 * — the flow's own server-side secret, so GitHub connect does not
 * newly depend on Google's `GOOGLE_TOKEN_ENCRYPTION_KEY`. Rotating
 * the OAuth App secret invalidates only in-flight states (10 min
 * TTL), never a stored connection: the token lives in its own
 * cookie, not in this state.
 */

export const GITHUB_OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function base64url(data: Buffer | string): string {
  return Buffer.from(data).toString("base64url");
}

/** Constant-time string equality (HMAC/state comparisons). */
function safeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "utf8");
  const bBuf = Buffer.from(b, "utf8");
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

/**
 * Sign an OAuth state payload `{ userId, nonce, exp }`. `key` is a
 * test seam — routes omit it and use the GitHub client secret from
 * env. Throws when no secret is configured (state cannot be verified
 * without one).
 */
export function signGitHubOAuthState(
  userId: string,
  key: string | null = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim() ||
    null,
  nowMs: number = Date.now()
): string {
  if (!key) {
    throw new Error(
      "GitHub OAuth state cannot be signed: set GITHUB_OAUTH_CLIENT_SECRET."
    );
  }
  const payload = base64url(
    JSON.stringify({
      userId,
      nonce: randomBytes(16).toString("hex"),
      exp: nowMs + GITHUB_OAUTH_STATE_TTL_MS,
    })
  );
  const sig = createHmac("sha256", key).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

/** Verify a state value; returns the user id or null when invalid/expired. */
export function verifyGitHubOAuthState(
  state: string,
  key: string | null = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim() ||
    null,
  nowMs: number = Date.now()
): string | null {
  if (!key || !state) return null;
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  const expected = createHmac("sha256", key).update(payload).digest("hex");
  if (!safeEqual(sig, expected)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as { userId?: unknown; exp?: unknown };
    if (typeof parsed.userId !== "string" || !parsed.userId) return null;
    if (typeof parsed.exp !== "number" || parsed.exp <= nowMs) return null;
    return parsed.userId;
  } catch {
    return null;
  }
}
