import { NextResponse } from "next/server";
import { getAuthedCaller } from "@/lib/supabase/server-user";
import { isGoogleOAuthConfigured } from "@/lib/google/oauth";
import { loadGoogleConnection } from "@/lib/google/connections";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/integrations/google/status
 * `{ configured, connected, scope }` for the signed-in caller.
 * `configured` = the deployment has Google OAuth env vars at all;
 * `connected` = this user has a stored, decryptable Google connection.
 * Callers without a session get `connected: false` (never a 401 —
 * the UI reads this state to render the connection panel).
 */
export async function GET(request: Request) {
  // A-P2-15 (2026-12-07, audit: read-only/status routes had no rate
  // limit): a status check is cheap and UI-polled, so 30/min per
  // caller is far above legit use and stops hammering.
  const limited = await enforceRateLimit(request, "google-status", 30, 60_000);
  if (limited) return limited;

  const configured = isGoogleOAuthConfigured();
  const caller = await getAuthedCaller(request);
  if (!caller) {
    return NextResponse.json({ configured, connected: false, scope: "" });
  }

  const connection = await loadGoogleConnection(caller.client, caller.userId);
  return NextResponse.json({
    configured,
    connected: connection !== null,
    scope: connection?.scope ?? "",
  });
}
