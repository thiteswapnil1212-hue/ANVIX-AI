import { NextResponse } from "next/server";
import { getVapidPublicKey, isPushConfigured } from "@/lib/notify/web-push";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/push/config — what the Settings UI needs to decide whether
 * push is even offerable: VAPID keys configured, and the public key to
 * subscribe with. No auth needed — the public key is public by design.
 */
export async function GET(request: Request) {
  // A-P2-15 (2026-12-07, audit: read-only/status routes had no rate
  // limit): public by design (the VAPID key is public), no DB or
  // upstream call, so the budget is the generous 60/min per IP —
  // far above Settings polling, enough to bound hammering.
  const limited = await enforceRateLimit(request, "push-config", 60, 60_000);
  if (limited) return limited;

  if (!isPushConfigured()) {
    return NextResponse.json({ configured: false, publicKey: null });
  }
  return NextResponse.json({
    configured: true,
    publicKey: getVapidPublicKey(),
  });
}
