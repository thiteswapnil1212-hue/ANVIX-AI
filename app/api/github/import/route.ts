import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import {
  getGitHubTokenFromRequest,
  importGitHubRepo,
} from "@/lib/github/server";
import { parseGitHubRepoUrl } from "@/lib/github/github";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Import a repo into the workspace: POST /api/github/import
 *
 * ANVIX auth required (401 without a valid session) — without it
 * this route was an unauthenticated public-repo proxy. The GitHub
 * token itself stays optional: public repos import without a
 * connection; private repos need the user's GitHub token (cookie).
 * The client writes the files into the workspace itself; nothing
 * is stored server-side.
 *
 * Body: { repoUrl } (or { owner, repo }). Reads the repo tree and
 * returns the importable source files (capped: 100 files, 1 MB
 * total, 200 KB per file, text files only — see lib/github/github.ts).
 */
export async function POST(req: Request) {
  // Public repos import without a connection, so this route can proxy
  // GitHub reads for anyone — cap it. 10/minute is far above legit
  // use (a user imports a repo or two at a time).
  const limited = await enforceRateLimit(req, "github-import", 10, 60_000);
  if (limited) return limited;

  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  let body: { repoUrl?: unknown; owner?: unknown; repo?: unknown };
  try {
    body = (await req.json()) as {
      repoUrl?: unknown;
      owner?: unknown;
      repo?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "invalid_body", message: "Send a JSON body." },
      { status: 400 }
    );
  }

  let owner: string | undefined;
  let repo: string | undefined;

  if (typeof body.repoUrl === "string") {
    const parsed = parseGitHubRepoUrl(body.repoUrl);
    if (!parsed) {
      return NextResponse.json(
        {
          error: "invalid_body",
          message: "That does not look like a GitHub repo (owner/repo or github.com/owner/repo).",
        },
        { status: 400 }
      );
    }
    owner = parsed.owner;
    repo = parsed.repo;
  } else if (
    typeof body.owner === "string" &&
    typeof body.repo === "string"
  ) {
    owner = body.owner;
    repo = body.repo;
  }

  if (!owner || !repo) {
    return NextResponse.json(
      {
        error: "invalid_body",
        message: "Send a repo URL or an owner and repo name.",
      },
      { status: 400 }
    );
  }

  const token = getGitHubTokenFromRequest(req, authed.userId);

  try {
    const files = await importGitHubRepo(token, owner, repo);
    return NextResponse.json({ owner, repo, files });
  } catch (error) {
    // P2-31: never return the upstream (GitHub) error text — log it
    // server-side and answer with a generic message.
    console.error("[ANVIX GITHUB IMPORT] Import failed:", error);
    return NextResponse.json(
      {
        error: "github_error",
        message: "Could not import the repo.",
      },
      { status: 502 }
    );
  }
}
