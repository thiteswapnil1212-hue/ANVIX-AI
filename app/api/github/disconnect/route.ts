import { NextResponse } from "next/server";

import { GITHUB_TOKEN_COOKIE } from "@/lib/github/server";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";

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
  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  const response = NextResponse.json({ disconnected: true });
  response.cookies.set(GITHUB_TOKEN_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/api/github",
    maxAge: 0,
  });
  return response;
}
