import { NextResponse } from "next/server";
import { getAuthedCaller } from "@/lib/supabase/server-user";
import { revokeApiKey } from "@/lib/api-keys";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/keys/:id/revoke — revoke one of the caller's keys.
 * Revocation takes effect immediately: the key's hash stays in the
 * table, but `verify_api_key` only returns non-revoked rows.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  // A-P1-4 (2026-12-07, audit: state-changing route with no rate limit):
  // revoking is a rare, deliberate action — 10/min per caller is far
  // above legit use and stops repeated revoke calls hammering the table.
  const limited = await enforceRateLimit(_request, "api-key-revoke", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(_request);
  if (!caller) {
    return NextResponse.json(
      { error: "Sign in to manage API keys." },
      { status: 401 }
    );
  }
  const revoked = await revokeApiKey(caller.client, caller.userId, id);
  if (!revoked) {
    return NextResponse.json(
      { error: "API key not found, already revoked, or not yours." },
      { status: 404 }
    );
  }
  return NextResponse.json({ revoked: true, id });
}
