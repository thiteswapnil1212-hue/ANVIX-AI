import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import { serviceSupabase } from "@/lib/supabase/server";
import {
  isTelegramConfigured,
  parseTelegramStartCode,
  sendTelegramMessage,
} from "@/lib/notify/telegram";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/telegram/webhook — Telegram Bot API webhook.
 *
 * The deployer points the bot here once (see docs/notifications.md):
 *   POST https://api.telegram.org/bot<token>/setWebhook
 *   { "url": "https://<site>/api/telegram/webhook",
 *     "secret_token": "<TELEGRAM_WEBHOOK_SECRET>" }
 *
 * Security: TELEGRAM_WEBHOOK_SECRET is REQUIRED. Calls without the
 * matching `X-Telegram-Bot-Api-Secret-Token` header are rejected, and
 * when the secret is not configured the endpoint rejects EVERYTHING
 * (fail-closed, P1-13) — the endpoint is otherwise callable by anyone
 * who guesses the URL, and a forged update must never be able to link
 * an account. Until TELEGRAM_WEBHOOK_SECRET is set in Vercel,
 * Telegram notifications via webhook do not work. The link itself
 * goes through the SECURITY DEFINER `link_telegram_account()` RPC, which
 * only consumes a valid, unused, unexpired code; an invalid code links
 * nothing and the reply never says whether a code exists.
 *
 * Only private chats are linked — a code sent in a group would hand the
 * user's notifications to that group.
 *
 * The /unlink branch calls `unlink_telegram_account()` through the
 * service-role client, not the anon client: migration 0028 revoked
 * the RPC's anon/authenticated grants (B-P1-3 — the anon grant let
 * anyone unlink any chat by chat id via PostgREST), so the
 * secret-checked webhook is the only caller left. The /start
 * <code> branch does the same for `link_telegram_account()`:
 * migration 0032 revoked that RPC's anon/authenticated grants too
 * (B-P2-4 — the anon grant made it an unauthenticated success
 * oracle), and made the code consume atomic, so the secret-checked
 * webhook through the service-role client is the only caller left.
 */

interface TelegramChat {
  id: number;
  type?: string;
  username?: string;
}

interface TelegramMessage {
  chat?: TelegramChat;
  text?: string;
}

export async function POST(request: Request) {
  // A-P2-15 (2026-12-07, audit: secret-gated route with no
  // brute-force throttle): generous 60/min per IP, applied BEFORE
  // the secret comparison so secret guessing is bounded. 60/min is
  // far above legitimate Telegram delivery (a few updates a minute
  // per bot), so genuine updates and their retries are unaffected —
  // only a guessing flood hits the 429, and its retries are
  // throttled under the same per-IP budget.
  const limited = await enforceRateLimit(
    request,
    "telegram-webhook",
    60,
    60_000
  );
  if (limited) return limited;

  if (!isTelegramConfigured()) {
    return NextResponse.json(
      { error: "Telegram bot is not configured." },
      { status: 503 }
    );
  }

  // P1-13: fail CLOSED. When TELEGRAM_WEBHOOK_SECRET is not
  // configured there is no way to tell a genuine Telegram delivery
  // from a forged POST, so process nothing — a forged update must
  // never reach /unlink or /start <code> linking. The webhook stays
  // rejected (401) until the secret is set in Vercel.
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "Telegram webhook is not configured." },
      { status: 401 }
    );
  }
  const header = request.headers.get("x-telegram-bot-api-secret-token");
  // Audit 2026-12-31 L1: constant-time compare (like the cron route),
  // not !==, so the secret cannot be guessed byte-by-byte by timing.
  const headerBuf = Buffer.from(header ?? "", "utf8");
  const secretBuf = Buffer.from(secret, "utf8");
  const secretMatches =
    headerBuf.length === secretBuf.length &&
    timingSafeEqual(headerBuf, secretBuf);
  if (!secretMatches) {
    return NextResponse.json({ error: "Forbidden." }, { status: 401 });
  }

  let update: { message?: TelegramMessage };
  try {
    update = (await request.json()) as { message?: TelegramMessage };
  } catch {
    return NextResponse.json({ ok: true });
  }

  const message = update.message;
  const chat = message?.chat;
  const text = message?.text ?? "";
  if (!chat) return NextResponse.json({ ok: true });

  const chatId = String(chat.id);
  const chatUsername = chat.username ?? null;

  // Always answer 200: Telegram retries non-2xx deliveries, and a retry
  // storm helps nobody. Failures are reported to the user in-chat.
  if (chat.type !== "private") {
    return NextResponse.json({ ok: true });
  }

  if (text.trim() === "/unlink") {
    // B-P1-3: the unlink RPC is service-role-only since migration
    // 0028, so the anon client cannot call it — and this branch is
    // reachable only after the webhook-secret gate above, so a
    // forged update can never reach it.
    if (serviceSupabase) {
      await serviceSupabase.rpc("unlink_telegram_account", {
        p_chat_id: chatId,
      });
      await sendTelegramMessage(
        chatId,
        "Unlinked — ANVIX will no longer send you Telegram notifications. Link again anytime from Settings."
      );
    } else {
      await sendTelegramMessage(
        chatId,
        "Could not unlink right now — the server is not connected to its database. Please try again later."
      );
    }
    return NextResponse.json({ ok: true });
  }

  const code = parseTelegramStartCode(text);
  if (!code) {
    await sendTelegramMessage(
      chatId,
      "Hi, I'm the ANVIX notifications bot. To link your ANVIX account, go to Settings → Telegram in ANVIX, tap “Get link code”, and send me /start <code>."
    );
    return NextResponse.json({ ok: true });
  }

  // B-P2-4: the link RPC is service-role-only since migration
  // 0032, so the anon client cannot call it — and this branch is
  // reachable only after the webhook-secret gate above, so a
  // forged update can never reach it.
  if (!serviceSupabase) {
    await sendTelegramMessage(
      chatId,
      "ANVIX could not link your account right now — the server is not connected to its database. Please try again later."
    );
    return NextResponse.json({ ok: true });
  }

  const { data, error } = await serviceSupabase.rpc("link_telegram_account", {
    p_code: code,
    p_chat_id: chatId,
    p_chat_username: chatUsername,
  });

  if (error || !data) {
    await sendTelegramMessage(
      chatId,
      "That link code didn't work — it may be expired or already used. Get a fresh code from Settings → Telegram in ANVIX and try again."
    );
    return NextResponse.json({ ok: true });
  }

  await sendTelegramMessage(
    chatId,
    "Linked! ANVIX will send your task results and daily question here. Send /unlink anytime to stop."
  );
  return NextResponse.json({ ok: true });
}
