import { NextResponse } from "next/server";

import { isGroqConfigured } from "@/lib/groq/config";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Model availability flag — `GET /api/models` returns whether a
 * Groq key is configured on this server, so the Model Guide can
 * show the Groq Deep-chain cards as Ready instead of Locked when
 * the server actually has the key (P2-22).
 *
 * The response is a BOOLEAN ONLY — it never contains the key, a
 * key fragment, or any other secret. No auth: the flag is
 * deployment-level, not user data (the Guide already says Groq is
 * "available in Deep when a Groq key is configured", and Deep's
 * behaviour reveals the same bit), and the Guide must show the
 * honest state to signed-out guests too. Rate-limited like the
 * other public paths (per-IP bucket when no verifiable token).
 */
export async function GET(request: Request) {
  const limited = await enforceRateLimit(request, "models", 30, 60_000);
  if (limited) return limited;

  return NextResponse.json({
    groqConfigured: isGroqConfigured(process.env.GROQ_API_KEY),
  });
}
