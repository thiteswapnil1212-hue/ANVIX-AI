import { NextResponse } from "next/server";
import { getAuthedCaller } from "@/lib/supabase/server-user";
import {
  buildGoogleAuthUrl,
  createOAuthState,
  getGoogleOAuthConfig,
  GOOGLE_OAUTH_NONCE_COOKIE,
  GOOGLE_OAUTH_NONCE_COOKIE_PATH,
  OAUTH_STATE_TTL_MS,
} from "@/lib/google/oauth";
import { getGoogleRedirectUri } from "../redirect-uri";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Start Google Calendar connect: signed-in users only.
 * Redirects the browser to Google's consent screen. The `state` is
 * HMAC-signed with the token-encryption key, so the callback can verify
 * it statelessly; its nonce is also stored in an httpOnly cookie so
 * the callback can bind the flow to this browser (audit 2026-12-31
 * lib D2 — without it, a consent link minted for one account could
 * land another person's calendar tokens on it). When Google OAuth is
 * not configured, this answers 503 with an honest message instead of
 * redirecting anywhere.
 */
export async function GET(request: Request) {
  // A-P2-15 (2026-12-07, audit: read-only/status routes had no rate
  // limit): starting an OAuth flow happens once per connect, so
  // 10/min per caller — the same budget as the GitHub auth starter —
  // is far above legit use and stops state-signing churn.
  const limited = await enforceRateLimit(request, "google-auth", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return NextResponse.json(
      { error: "Sign in to connect Google Calendar." },
      { status: 401 }
    );
  }

  const config = getGoogleOAuthConfig();
  if (!config) {
    return NextResponse.json(
      {
        error: "Google Calendar is not configured on this deployment yet.",
      },
      { status: 503 }
    );
  }

  let created: { state: string; nonce: string };
  try {
    created = createOAuthState(caller.userId);
  } catch {
    return NextResponse.json(
      {
        error: "Google Calendar is not configured on this deployment yet.",
      },
      { status: 503 }
    );
  }

  const url = buildGoogleAuthUrl(
    config,
    getGoogleRedirectUri(request),
    created.state
  );
  const response = NextResponse.redirect(url);
  response.cookies.set(GOOGLE_OAUTH_NONCE_COOKIE, created.nonce, {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(request.url).protocol === "https:",
    path: GOOGLE_OAUTH_NONCE_COOKIE_PATH,
    maxAge: Math.floor(OAUTH_STATE_TTL_MS / 1000),
  });
  return response;
}
