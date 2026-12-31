import { NextResponse } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getAuthedCaller } from "@/lib/supabase/server-user";
import { extractApiKey, verifyApiKey } from "@/lib/api-keys";
import { getGoogleOAuthConfig } from "@/lib/google/oauth";
import { getValidAccessToken } from "@/lib/google/connections";
import { createAnvixMcpServer } from "@/lib/mcp/server";
import { rateLimit } from "@/lib/rate-limit";
import { serviceSupabase } from "@/lib/supabase/server";
import { recordUsage } from "@/lib/usage/meter";
import { flushUsageInBackground } from "@/lib/usage/server-flush";
import { enforceDailyAllowance } from "../_lib/daily-allowance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * ANVIX as an MCP server — POST /api/mcp (Streamable HTTP, stateless).
 *
 * Auth (per user, required): a Supabase Bearer token for the caller's
 * ANVIX account, or an ANVIX API key (`X-API-Key`). API-key callers can
 * use `anvix_chat`; the calendar tools need a signed-in session (their
 * Google connection lives under the user's Supabase login) and report
 * honestly that Calendar is not connected for key-based calls.
 * Unauthenticated requests get 401, never a protocol error.
 *
 * A GET returns a plain-JSON description for humans (clients must POST).
 * Each POST creates a fresh server + stateless transport, handles the
 * one request, and closes — no session is kept between requests.
 */
export async function GET() {
  return NextResponse.json({
    name: "anvix-ai",
    version: "0.1.0",
    protocol: "MCP Streamable HTTP (stateless)",
    auth: "Authorization: Bearer <supabase access token>",
    tools: ["anvix_chat", "anvix_calendar_today", "anvix_calendar_create"],
    note: "MCP clients must POST JSON-RPC to this endpoint.",
  });
}

export async function POST(request: Request) {
  const bearerCaller = await getAuthedCaller(request);
  let userId: string | null = bearerCaller?.userId ?? null;
  if (!userId) {
    const candidate = extractApiKey(request);
    if (candidate) {
      const verified = await verifyApiKey(candidate);
      if (verified?.scopes.includes("chat")) userId = verified.userId;
    }
  }
  if (!userId) {
    return NextResponse.json(
      {
        error:
          "Unauthorized: send a Supabase Bearer token or an ANVIX API key (X-API-Key).",
      },
      { status: 401 }
    );
  }
  const caller = bearerCaller ?? null;

  // Shared-quota guard: MCP calls burn the same Gemini key as chat.
  const { ok, retryAfterSeconds } = rateLimit(
    `mcp:user:${userId}`,
    20,
    60_000
  );
  if (!ok) {
    return NextResponse.json(
      {
        error: "Too many requests. Please slow down and try again shortly.",
        retryAfterSeconds,
      },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
    );
  }

  // Daily connected-tool allowance (audit U1, mcp 50/day): only
  // actual tool calls count — initialize/tools-list handshakes are
  // free and must not be blocked. Peek at a clone; the transport
  // still consumes the original body. API-key callers have no
  // authed client, so the usage read goes through the service
  // client (filtered to this user); without one it fails open.
  let isToolCall = false;
  try {
    const peek = (await request.clone().json()) as {
      method?: unknown;
    } | null;
    isToolCall = peek?.method === "tools/call";
  } catch {
    isToolCall = false;
  }
  if (isToolCall) {
    const overAllowance = await enforceDailyAllowance(
      bearerCaller?.client ?? serviceSupabase,
      userId,
      "mcp"
    );
    if (overAllowance) return overAllowance;
    recordUsage("mcp", `user:${userId}`);
    flushUsageInBackground(request);
  }

  const config = getGoogleOAuthConfig();
  const server = createAnvixMcpServer({
    userId,
    getCalendarAccessToken: async () => {
      // Calendar needs the user's Supabase session; API-key callers
      // have none, so the calendar tools report "not connected".
      if (!config || !caller) return null;
      return getValidAccessToken(caller.client, caller.userId, config);
    },
  });

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (error) {
    try {
      await transport.close();
    } catch {
      // already closed
    }
    // P2-31: never return the upstream error text — log it
    // server-side and answer with a generic message.
    console.error("[ANVIX MCP] Request failed:", error);
    return NextResponse.json(
      { error: "MCP request failed. Please try again." },
      { status: 500 }
    );
  }
}
