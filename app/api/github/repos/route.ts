import { NextResponse } from "next/server";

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
  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  const token = getGitHubTokenFromRequest(req);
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
    return NextResponse.json(
      {
        error: "github_error",
        message:
          error instanceof Error ? error.message : "Could not list repos.",
      },
      { status: 502 }
    );
  }
}
