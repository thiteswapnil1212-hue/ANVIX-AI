import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/rate-limit";
import {
  requireAuthedServerContext,
  type AuthedServerContext,
} from "@/lib/supabase/server-auth";
import { getGitHubTokenFromRequest } from "@/lib/github/server";
import { listRemoteMcpTools } from "@/lib/mcp/client";
import {
  deleteMcpConnection,
  getMcpConnectionState,
  listRecentMcpToolCalls,
  resolveMcpAccess,
  saveMcpPat,
  setMcpEnabled,
} from "@/lib/mcp/connections";
import { getMcpServer } from "@/lib/mcp/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * MCP connections (Phase 1: GitHub read-only).
 *
 * GET  /api/mcp/connections — status + recent tool activity.
 *      Status only: a token is NEVER returned to the browser.
 * POST /api/mcp/connections — { action }:
 *      "check"       discovery (`tools/list`) with the resolved
 *                    token (stored PAT first, else the GitHub OAuth
 *                    cookie token) — verifies server + token and
 *                    reports how many tools the server offers.
 *      "save-pat"    { pat } — discovery FIRST with the pasted PAT;
 *                    only a token GitHub accepts is stored
 *                    (encrypted). A rejected PAT is never saved.
 *      "set-enabled" { enabled } — the Deep-mode tools toggle.
 *      "disconnect"  — clear the stored PAT and record tools OFF
 *                    (tombstone row), so the separate GitHub OAuth
 *                    cookie can never resurrect the connection.
 *
 * Honesty rules: a missing `mcp_connections` table (migration 0038
 * not applied yet) answers "not set up yet", a rejected token
 * answers "reconnect needed" — never a fake connected state.
 */

const SERVER_ID = "github" as const;

async function statusPayload(
  request: Request,
  authed: AuthedServerContext
) {
  const client = authed.client;
  const state = await getMcpConnectionState(client, authed.userId, SERVER_ID);
  const oauthConnected =
    getGitHubTokenFromRequest(request, authed.userId) !== null;
  const recent = await listRecentMcpToolCalls(client, authed.userId, 10);
  return {
    tableAvailable: state.tableAvailable,
    github: {
      enabled: state.enabled,
      hasPat: state.hasPat,
      patUnreadable: state.patUnreadable,
      patLast4: state.patLast4,
      oauthConnected,
      // Fail closed (H1): connected means a usable credential AND
      // tools explicitly enabled — a bare OAuth cookie after
      // disconnect/disable is not "connected".
      connected:
        state.enabled &&
        (state.hasPat || (oauthConnected && !state.patUnreadable)),
      source: state.hasPat
        ? "pat"
        : state.enabled && oauthConnected && !state.patUnreadable
          ? "oauth-cookie"
          : null,
      curatedTools: getMcpServer(SERVER_ID)?.tools.length ?? 0,
    },
    recentCalls: recent.calls,
    auditAvailable: recent.tableAvailable,
  };
}

export async function GET(request: Request) {
  const limited = await enforceRateLimit(request, "mcp-connections", 30, 60_000);
  if (limited) return limited;

  const authed = await requireAuthedServerContext(request);
  if (authed instanceof Response) return authed;

  return NextResponse.json(
    await statusPayload(request, authed)
  );
}

export async function POST(request: Request) {
  const limited = await enforceRateLimit(
    request,
    "mcp-connections-write",
    10,
    60_000
  );
  if (limited) return limited;

  const authed = await requireAuthedServerContext(request);
  if (authed instanceof Response) return authed;

  let body: { action?: unknown; pat?: unknown; enabled?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const server = getMcpServer(SERVER_ID);
  if (!server) {
    return NextResponse.json({ error: "Unknown server." }, { status: 400 });
  }

  if (body.action === "check") {
    const access = await resolveMcpAccess(
      authed.client,
      authed.userId,
      SERVER_ID,
      getGitHubTokenFromRequest(request, authed.userId)
    );
    if (!access.token) {
      return NextResponse.json({
        connected: false,
        reconnectNeeded: true,
        error: access.patUnreadable
          ? "The stored GitHub token can no longer be read. Paste it again to reconnect."
          : !access.enabled
            ? "GitHub tools are turned off. Turn them on, or paste a personal access token."
            : "No GitHub token available. Connect GitHub above, or paste a personal access token.",
      });
    }
    const discovery = await listRemoteMcpTools(server.url, {
      token: access.token,
    });
    if (!discovery.success) {
      return NextResponse.json({
        connected: false,
        reconnectNeeded: true,
        source: access.source,
        error:
          "GitHub did not accept the current token for its tool server. Reconnect GitHub, or paste a personal access token below.",
      });
    }
    return NextResponse.json({
      connected: true,
      source: access.source,
      toolsAvailable: discovery.tools.length,
      curatedTools: server.tools.length,
    });
  }

  if (body.action === "save-pat") {
    const pat = typeof body.pat === "string" ? body.pat.trim() : "";
    if (
      pat.length < 20 ||
      !(pat.startsWith("github_pat_") || pat.startsWith("ghp_"))
    ) {
      return NextResponse.json(
        {
          error:
            "That does not look like a GitHub personal access token (it should start with github_pat_ or ghp_).",
        },
        { status: 400 }
      );
    }
    // Discovery first: only a token GitHub accepts gets stored.
    const discovery = await listRemoteMcpTools(server.url, { token: pat });
    if (!discovery.success) {
      return NextResponse.json(
        {
          error:
            "GitHub did not accept that token for its tool server, so it was not saved. Check the token and its permissions, then try again.",
        },
        { status: 400 }
      );
    }
    const saved = await saveMcpPat(authed.client, authed.userId, SERVER_ID, pat);
    if (!saved.ok) {
      return NextResponse.json(
        {
          error:
            saved.reason === "encryption-not-configured"
              ? "Token storage is not configured on this deployment yet, so the token was not saved."
              : saved.reason === "not-set-up"
                ? "The token works, but storage is not set up yet on this deployment, so it was not saved."
                : "The token works, but saving it failed. Please try again.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json({
      connected: true,
      source: "pat",
      toolsAvailable: discovery.tools.length,
      curatedTools: server.tools.length,
      ...(await statusPayload(request, authed)),
    });
  }

  if (body.action === "set-enabled") {
    if (typeof body.enabled !== "boolean") {
      return NextResponse.json(
        { error: "enabled must be true or false." },
        { status: 400 }
      );
    }
    const result = await setMcpEnabled(
      authed.client,
      authed.userId,
      SERVER_ID,
      body.enabled
    );
    if (!result.ok) {
      return NextResponse.json(
        {
          error:
            result.reason === "not-set-up"
              ? "Storage is not set up yet on this deployment, so the toggle was not saved."
              : "Saving the toggle failed. Please try again.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json(await statusPayload(request, authed));
  }

  if (body.action === "disconnect") {
    const result = await deleteMcpConnection(
      authed.client,
      authed.userId,
      SERVER_ID
    );
    if (!result.ok) {
      return NextResponse.json(
        {
          error:
            result.reason === "not-set-up"
              ? "Storage is not set up yet on this deployment, so there is no stored token to remove."
              : "Disconnecting failed. Please try again.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json(await statusPayload(request, authed));
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
