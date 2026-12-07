import { NextResponse } from "next/server";
import { getAuthenticatedCaller } from "@/lib/notify/auth";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/notifications/telegram/unlink — remove the caller's Telegram
 * link. Auth required. The bot stops being able to reach them (it only
 * ever knew their chat id through the link row).
 */
export async function POST(request: Request) {
  // A-P1-4 (2026-12-07, audit: state-changing route with no rate limit):
  // unlinking is a rare, deliberate action — 10/min per caller is far
  // above legit use and stops repeated unlink churn.
  const limited = await enforceRateLimit(request, "telegram-unlink", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthenticatedCaller(request);
  if (!caller) {
    return NextResponse.json(
      { error: "Sign in to manage Telegram notifications." },
      { status: 401 }
    );
  }

  const { error } = await caller.client
    .from("telegram_links")
    .delete()
    .eq("user_id", caller.userId);

  if (error) {
    return NextResponse.json(
      { error: "Could not unlink Telegram." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
