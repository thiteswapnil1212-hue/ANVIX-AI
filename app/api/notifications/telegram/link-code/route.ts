import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/rate-limit";
import {
  getAuthenticatedCaller,
  isMissingTableError,
} from "@/lib/notify/auth";
import { mintTelegramLinkCode } from "@/lib/notify/telegram-link-code";
import {
  generateLinkCode,
  getTelegramBotUsername,
  isTelegramConfigured,
} from "@/lib/notify/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CODE_TTL_MS = 10 * 60 * 1000;

/**
 * POST /api/notifications/telegram/link-code — mint a single-use,
 * 10-minute link code for the signed-in user. The user opens the bot and
 * sends `/start <code>`; the webhook consumes the code and links their
 * Telegram chat. 5 codes/minute per caller.
 */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, "telegram-link", 5, 60_000);
  if (limited) return limited;

  const caller = await getAuthenticatedCaller(request);
  if (!caller) {
    return NextResponse.json(
      { error: "Sign in to link Telegram." },
      { status: 401 }
    );
  }

  if (!isTelegramConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        error:
          "Telegram notifications are not configured on this deployment yet.",
      },
      { status: 503 }
    );
  }

  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();

  // Codes are random 8-char strings; a collision is near-impossible, but
  // retry twice rather than surfacing a 500 if one ever happens.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = generateLinkCode();
    // Storage switch lives in lib (mintTelegramLinkCode): migration
    // 0040 dual-path — mint_telegram_link_code RPC first (it forces
    // user + 10-minute expiry + unused), legacy insert only while
    // the function does not exist. Errors pass through unchanged, so
    // the 23505 collision retry and missing-table branches below
    // work on both paths.
    const minted = await mintTelegramLinkCode(caller.client, {
      userId: caller.userId,
      code,
      expiresAt,
    });
    if (minted.ok) {
      return NextResponse.json({
        ok: true,
        code,
        expiresAt: minted.expiresAt,
        botUsername: getTelegramBotUsername(),
      });
    }
    // Unique-violation on the code itself: retry with a fresh code.
    if ((minted.error as { code?: string } | null)?.code === "23505") {
      continue;
    }
    if (
      isMissingTableError(
        minted.error as { code?: string; message?: string } | null
      )
    ) {
      return NextResponse.json(
        {
          error:
            "Telegram notifications are not set up on this deployment yet.",
        },
        { status: 503 }
      );
    }
    // P2-32: any other database failure is the service being
    // unavailable — 503 with the same honest message.
    return NextResponse.json(
      { error: "Could not create a link code." },
      { status: 503 }
    );
  }

  // P2-32: three code collisions in a row means the service could
  // not complete the request — 503 with the same honest message.
  return NextResponse.json(
    { error: "Could not create a link code — please try again." },
    { status: 503 }
  );
}
