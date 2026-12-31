import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import {
  getGitHubTokenFromRequest,
  listUserRepos,
} from "@/lib/github/server";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * List the user's repos (for the import picker): GET /api/github/repos
 *
 * ANVIX auth required (401 without a valid session); a GitHub
 * token is also required (401 github_not_connected without one).
 */
export async function GET(req: Request) {
  // Each call hits the GitHub API with the user's token — cap it.
  // 30/minute matches the calendar list limit; the picker loads once.
  const limited = await enforceRateLimit(req, "github-repos", 30, 60_000);
  if (limited) return limited;

  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  const token = getGitHubTokenFromRequest(req, authed.userId);
  if (!token) {
    return NextResponse.json(
      {
        error: "github_not_connected",
        message: "Connect your GitHub account in Settings first.",
      },
      { status: 401 }
    );
  }

  try {
    const repos = await listUserRepos(token);
    return NextResponse.json({ repos });
  } catch (error) {
    // P2-31: never return the upstream (GitHub) error text — log it
    // server-side and answer with a generic message.
    console.error("[ANVIX GITHUB REPOS] List failed:", error);
    return NextResponse.json(
      {
        error: "github_error",
        message: "Could not list repos.",
      },
      { status: 502 }
    );
  }
}
