import { NextResponse } from "next/server";
import {
  exchangeAuthCode,
  getGoogleOAuthConfig,
  GOOGLE_OAUTH_NONCE_COOKIE,
  GOOGLE_OAUTH_NONCE_COOKIE_PATH,
  oauthNonceMatches,
  verifyOAuthStateWithNonce,
} from "@/lib/google/oauth";
import { enforceRateLimit } from "@/lib/rate-limit";
import { encryptToken } from "@/lib/google/crypto";
import { saveGoogleConnection } from "@/lib/google/connections";
import {
  GOOGLE_SETUP_COOKIE,
  SETUP_TTL_MS,
  setupPayloadFromTokens,
  signSetupPayload,
} from "@/lib/google/setup-cookie";
import { getServiceClient } from "@/lib/supabase/server-user";
import { getGoogleRedirectUri } from "../redirect-uri";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function redirectToCalendar(request: Request, params: Record<string, string>) {
  const url = new URL("/calendar", new URL(request.url).origin);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const response = NextResponse.redirect(url);
  // The nonce cookie is single-use: clear it on every callback
  // outcome so a replayed callback URL cannot reuse it.
  response.cookies.set(GOOGLE_OAUTH_NONCE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(request.url).protocol === "https:",
    path: GOOGLE_OAUTH_NONCE_COOKIE_PATH,
    maxAge: 0,
  });
  return response;
}

function readNonceCookie(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === GOOGLE_OAUTH_NONCE_COOKIE) {
      try {
        return decodeURIComponent(rest.join("=") ?? "");
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Google OAuth callback (`?code=…&state=…`).
 *
 * Verifies the HMAC-signed state (which carries the user id) AND the
 * browser nonce cookie set at auth-start (audit 2026-12-31 lib D2:
 * the state alone does not prove this browser started the flow, so
 * without the nonce check a consent link minted for one account
 * could land another person's tokens on it via the service-role
 * write). Then exchanges the code for tokens and stores the
 * connection:
 * - with `SUPABASE_SERVICE_ROLE_KEY` set: writes the row directly and
 *   redirects to `/calendar?google_connected=1`;
 * - without it: stores the encrypted tokens in a short-lived, httpOnly,
 *   signed setup cookie and redirects to `/calendar?google_setup=1`,
 *   where the page completes the save through an authed API call.
 * Any failure redirects to `/calendar` with `google_error` instead of
 * ever showing a stack trace or a bare 500.
 */
export async function GET(request: Request) {
  // Audit 2026-12-31 M2: this was the only route with no rate limit.
  // 10/hour per caller (same as the GitHub callback) is far above
  // legit use — one callback per connect, plus a retry or two — and
  // bounds code-exchange hammering.
  const limited = await enforceRateLimit(
    request,
    "google-callback",
    10,
    3_600_000
  );
  if (limited) return limited;

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const googleError = url.searchParams.get("error");

  if (googleError) {
    return redirectToCalendar(request, {
      google_error: "Google sign-in was cancelled or denied.",
    });
  }
  if (!code || !state) {
    return redirectToCalendar(request, {
      google_error: "Google did not return a complete sign-in response.",
    });
  }

  const verified = verifyOAuthStateWithNonce(state);
  if (
    !verified ||
    !oauthNonceMatches(readNonceCookie(request), verified.nonce)
  ) {
    return redirectToCalendar(request, {
      google_error: "The sign-in request expired or was tampered with. Please try again.",
    });
  }
  const userId = verified.userId;

  const config = getGoogleOAuthConfig();
  if (!config) {
    return redirectToCalendar(request, {
      google_error: "Google Calendar is not configured on this deployment.",
    });
  }

  const tokens = await exchangeAuthCode(
    config,
    code,
    getGoogleRedirectUri(request)
  );
  if (!tokens || !tokens.refreshToken) {
    return redirectToCalendar(request, {
      google_error:
        "Google did not return a refresh token. Please disconnect first in Google Account settings and try again.",
    });
  }

  // Path 1: service-role write (optional env key). serviceRole:true
  // because the save RPC binds auth.uid() (null for service-role) —
  // the signed state above already verified userId out of band, and
  // the direct write is the post-0040-correct path for this client.
  const service = getServiceClient();
  if (service) {
    const saved = await saveGoogleConnection(service, userId, tokens, {
      serviceRole: true,
    });
    if (!saved) {
      return redirectToCalendar(request, {
        google_error:
          "Connected to Google, but the connection could not be saved (encryption key or database).",
      });
    }
    return redirectToCalendar(request, { google_connected: "1" });
  }

  // Path 2: signed setup cookie; the Calendar page completes the save.
  const payload = setupPayloadFromTokens(userId, tokens, encryptToken);
  const signed = payload ? signSetupPayload(payload) : null;
  if (!signed) {
    return redirectToCalendar(request, {
      google_error:
        "Connected to Google, but the connection could not be saved (encryption key missing).",
    });
  }

  const response = redirectToCalendar(request, { google_setup: "1" });
  response.cookies.set(GOOGLE_SETUP_COOKIE, signed, {
    httpOnly: true,
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: "/api/integrations/google/complete",
    maxAge: Math.floor(SETUP_TTL_MS / 1000),
  });
  return response;
}
