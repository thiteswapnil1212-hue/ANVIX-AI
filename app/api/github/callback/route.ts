import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import {
  encodeGitHubTokenCookie,
  GITHUB_OAUTH_STATE_COOKIE,
  GITHUB_TOKEN_COOKIE,
  GITHUB_TOKEN_COOKIE_PATH,
  GITHUB_TOKEN_MAX_AGE_SECONDS,
} from "@/lib/github/server";
import { verifyGitHubOAuthState } from "@/lib/github/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GitHub OAuth callback: GET /api/github/callback?code=…&state=…
 *
 * Checks `state` against the cookie set by /api/github/auth, then
 * verifies the HMAC signature on the state itself (A-P2-1): the
 * state was signed for one ANVIX user id at the start of the flow,
 * so a state minted for another user — or tampered with, or past
 * its 10-minute expiry — cannot redeem a token here. The callback
 * arrives from github.com as a plain browser redirect with no
 * Bearer token, so the signed state (like Google's callback) is
 * the binding; the user id it carries is the gate, and the token
 * is set only in the browser that holds the state cookie.
 * It then exchanges the code for a user access token using the Client
 * Secret (env GITHUB_OAUTH_CLIENT_SECRET — server-side only, never
 * shipped to the browser). The token is stored in an httpOnly
 * cookie scoped to /api (so /api/chat and /api/mcp/connections can
 * read it too — audit 2026-12-31 H2), signed and bound to the ANVIX
 * user id from the verified state: the browser can never read it,
 * it is never written to the database, and no other ANVIX account
 * on the same browser can use it.
 * No GitHub account is created here — the user authorises their
 * own existing account.
 */
export async function GET(req: Request) {
  // Exchanges the OAuth code for a token with github.com — cap it so
  // a script cannot hammer the token endpoint. 10/hour is far above
  // legit use (one callback per connect, plus a retry or two).
  const limited = await enforceRateLimit(req, "github-callback", 10, 3_600_000);
  if (limited) return limited;

  const origin = new URL(req.url).origin;
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  const settingsUrl = (params: Record<string, string>) => {
    const target = new URL("/settings", origin);
    for (const [key, value] of Object.entries(params)) {
      target.searchParams.set(key, value);
    }
    return target;
  };

  const cookieHeader = req.headers.get("cookie") ?? "";
  const expectedState = cookieHeader
    .split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === GITHUB_OAUTH_STATE_COOKIE)?.[1];

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(
      settingsUrl({ github: "error", reason: "state_mismatch" })
    );
  }

  // A-P2-1: the state must also verify as HMAC-signed for an ANVIX
  // user (signed at the start by /api/github/auth). The cookie check
  // above binds the flow to this browser; the signature binds it to
  // the user who started it — a state minted for another user, or
  // tampered with, or expired, fails here even if the cookie matches.
  const connectedUserId = verifyGitHubOAuthState(state);
  if (!connectedUserId) {
    return NextResponse.redirect(
      settingsUrl({ github: "error", reason: "state_mismatch" })
    );
  }

  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      settingsUrl({ github: "error", reason: "not_configured" })
    );
  }

  try {
    const response = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: `${origin}/api/github/callback`,
        }),
      }
    );

    const data = (await response.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!response.ok || !data.access_token) {
      return NextResponse.redirect(
        settingsUrl({ github: "error", reason: "exchange_failed" })
      );
    }

    // Bind the token to the ANVIX user from the signed state; if it
    // cannot be signed (secret rotated away mid-flow) fail closed
    // instead of setting an unbound cookie.
    const boundCookie = encodeGitHubTokenCookie(
      connectedUserId,
      data.access_token
    );
    if (!boundCookie) {
      return NextResponse.redirect(
        settingsUrl({ github: "error", reason: "not_configured" })
      );
    }
    const redirect = NextResponse.redirect(
      settingsUrl({ github: "connected" })
    );
    redirect.cookies.set(GITHUB_TOKEN_COOKIE, boundCookie, {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https://"),
      path: GITHUB_TOKEN_COOKIE_PATH,
      maxAge: GITHUB_TOKEN_MAX_AGE_SECONDS,
    });
    redirect.cookies.set(GITHUB_OAUTH_STATE_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https://"),
      path: "/api/github",
      maxAge: 0,
    });
    return redirect;
  } catch {
    return NextResponse.redirect(
      settingsUrl({ github: "error", reason: "exchange_failed" })
    );
  }
}
