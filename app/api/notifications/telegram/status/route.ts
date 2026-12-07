import { NextResponse } from "next/server";
import { getAuthenticatedCaller } from "@/lib/notify/auth";
import {
  getTelegramBotUsername,
  isTelegramConfigured,
} from "@/lib/notify/telegram";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/notifications/telegram/status — is the bot configured, and is
 * this user linked? Auth required.
 */
export async function GET(request: Request) {
  // A-P2-15 (2026-12-07, audit: read-only/status routes had no rate
  // limit): a status check is cheap and UI-polled, so 30/min per
  // caller is far above legit use and stops hammering.
  const limited = await enforceRateLimit(
    request,
    "telegram-status",
    30,
    60_000
  );
  if (limited) return limited;

  const caller = await getAuthenticatedCaller(request);
  if (!caller) {
    return NextResponse.json(
      { error: "Sign in to manage Telegram notifications." },
      { status: 401 }
    );
  }

  if (!isTelegramConfigured()) {
    return NextResponse.json({ configured: false, linked: false });
  }

  const { data } = await caller.client
    .from("telegram_links")
    .select("chat_id, chat_username, linked_at")
    .eq("user_id", caller.userId)
    .maybeSingle();

  const link = data as {
    chat_id: string;
    chat_username: string | null;
    linked_at: string;
  } | null;

  return NextResponse.json({
    configured: true,
    botUsername: getTelegramBotUsername(),
    linked: link !== null,
    chatUsername: link?.chat_username ?? null,
    linkedAt: link?.linked_at ?? null,
  });
}
