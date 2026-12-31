import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import {
  getGitHubTokenFromRequest,
  githubTokenCookieClearHeaders,
} from "@/lib/github/server";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GitHub connection status: GET /api/github/status
 *
 * ANVIX auth required (401 without a valid session).
 *
 * `configured` is false when the deployment has no OAuth Client ID
 * — the Settings panel then says so instead of offering a dead
 * Connect button. `connected` is verified live against
 * api.github.com/user, so a revoked token shows as disconnected
 * (and its cookie is cleared).
 */
export async function GET(req: Request) {
  // A-P2-15 (2026-12-07, audit: read-only/status routes had no rate
  // limit): a status check is cheap and UI-polled, so 30/min per
  // caller is far above legit use and stops hammering (this route
  // also calls api.github.com live, so abuse costs upstream calls).
  const limited = await enforceRateLimit(req, "github-status", 30, 60_000);
  if (limited) return limited;

  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  const configured = Boolean(process.env.GITHUB_OAUTH_CLIENT_ID);
  const token = getGitHubTokenFromRequest(req, authed.userId);

  if (!token) {
    return NextResponse.json({ configured, connected: false });
  }

  try {
    const response = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ANVIX-AI",
      },
    });

    if (!response.ok) {
      const cleared = NextResponse.json({ configured, connected: false });
      for (const header of githubTokenCookieClearHeaders(
        new URL(req.url).protocol === "https:"
      )) {
        cleared.headers.append("Set-Cookie", header);
      }
      return cleared;
    }

    const user = (await response.json()) as { login?: string };
    return NextResponse.json({
      configured,
      connected: true,
      login: user.login ?? null,
    });
  } catch {
    return NextResponse.json({ configured, connected: false });
  }
}
