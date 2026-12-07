import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import {
  GITHUB_OAUTH_STATE_COOKIE,
} from "@/lib/github/server";
import { signGitHubOAuthState } from "@/lib/github/oauth";
import { getAuthedCaller } from "@/lib/supabase/server-user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Start GitHub OAuth: GET /api/github/auth
 *
 * Returns `{ authorizeUrl }` as JSON — the Settings panel fetches
 * this route with the caller's Bearer token and navigates to the
 * URL itself. A plain browser navigation cannot start the flow: the
 * Supabase session lives in browser storage, so a navigation
 * carries no ANVIX identity and the caller check below would fail.
 *
 * The `state` is HMAC-signed for the signed-in caller
 * (`lib/github/oauth.ts`, `{ userId, nonce, exp }`, 10-min TTL), so
 * the callback can verify the flow belongs to that ANVIX user
 * (A-P2-1). The signed state is also stored in a short-lived
 * httpOnly cookie and checked by the callback (browser binding).
 * Redirects to github.com/login/oauth/authorize with this app's
 * Client ID (env GITHUB_OAUTH_CLIENT_ID — the user registers the
 * OAuth App himself; nothing is hard-coded). Scope `repo` covers
 * creating repos and pushing files, plus reading private repos for
 * import.
 */
export async function GET(req: Request) {
  // Starts the OAuth flow (state cookie + redirect). No server-side
  // external call here, but unbounded starts churn state cookies —
  // cap it. 10/minute is far above legit use (one click per connect).
  const limited = await enforceRateLimit(req, "github-auth", 10, 60_000);
  if (limited) return limited;

  // The state is signed for this ANVIX user, so the starter must
  // know who is connecting — a signed-out caller gets a 401, never
  // an unsigned state.
  const caller = await getAuthedCaller(req);
  if (!caller) {
    return NextResponse.json(
      { error: "Sign in to connect GitHub." },
      { status: 401 }
    );
  }

  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return NextResponse.json(
      {
        error: "github_not_configured",
        message:
          "GitHub export is not set up on this deployment yet (GITHUB_OAUTH_CLIENT_ID / GITHUB_OAUTH_CLIENT_SECRET missing).",
      },
      { status: 503 }
    );
  }

  const origin = new URL(req.url).origin;
  let state: string;
  try {
    state = signGitHubOAuthState(caller.userId);
  } catch {
    return NextResponse.json(
      {
        error: "github_not_configured",
        message:
          "GitHub export is not set up on this deployment yet (GITHUB_OAUTH_CLIENT_SECRET missing).",
      },
      { status: 503 }
    );
  }

  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set(
    "redirect_uri",
    `${origin}/api/github/callback`
  );
  authorize.searchParams.set("scope", "repo");
  authorize.searchParams.set("state", state);

  const response = NextResponse.json({
    authorizeUrl: authorize.toString(),
  });
  response.cookies.set(GITHUB_OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https://"),
    path: "/api/github",
    maxAge: 10 * 60,
  });
  return response;
}
