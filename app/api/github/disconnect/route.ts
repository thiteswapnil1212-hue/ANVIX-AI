import { NextResponse } from "next/server";

import { githubTokenCookieClearHeaders } from "@/lib/github/server";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Disconnect GitHub: POST /api/github/disconnect — clears the token cookie.
 *
 * ANVIX auth required (401 without a valid session). Sign-out also
 * calls this route (see AuthProvider.signOut) so a `repo`-scope
 * token never survives into the next user of a shared browser.
 */
export async function POST(req: Request) {
  // A-P1-4 (2026-12-07, audit: state-changing route with no rate limit):
  // disconnecting is a rare, deliberate action — 10/min per caller is far
  // above legit use (sign-out calls this once) and stops repeated calls.
  const limited = await enforceRateLimit(req, "github-disconnect", 10, 60_000);
  if (limited) return limited;

  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  const response = NextResponse.json({ disconnected: true });
  // Clear both the current /api scope and the pre-fix /api/github
  // scope so no stale token cookie survives disconnect/sign-out.
  for (const header of githubTokenCookieClearHeaders(
    new URL(req.url).protocol === "https:"
  )) {
    response.headers.append("Set-Cookie", header);
  }
  return response;
}
