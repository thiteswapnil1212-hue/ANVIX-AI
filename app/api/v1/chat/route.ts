import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { rateLimit } from "@/lib/rate-limit";
import {
  extractApiKey,
  verifyApiKey,
  PUBLIC_API_GLOBAL_DAILY_CAP,
} from "@/lib/api-keys";
import { recordUsage } from "@/lib/usage/meter";
import { flushUsageInBackground } from "@/lib/usage/server-flush";
import { CHAT_MODEL_ID } from "@/lib/gemini/model-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_PROMPT_CHARS = 8000;

/**
 * POST /api/v1/chat — the public API.
 * Auth: `X-API-Key: anvix_live_...` (or `Authorization: Bearer ...`).
 * Body: `{ prompt: string }`. Returns `{ reply, model }`.
 *
 * Quota: per-key per-minute limit + per-key hard daily cap from the
 * key's row, plus a global daily ceiling across all keys, all on the
 * app's shared Gemini key. In-app BYOK exists (Settings), but this
 * public API is not tied into it yet — calls always run on the shared
 * key, so the caps must not rise until that tie-in lands. See
 * docs/public-api.md.
 *
 * A-P2-5: public-API calls ARE recorded into the owner's own meter
 * (chat scope, per key owner — see the recordUsage call below), so
 * they show in the Settings meters like any other chat send. The
 * "daily" cap here is a rolling 24-hour window per key (86,400,000 ms
 * sliding), NOT a UTC calendar day like lib/daily-cap.ts — the 429
 * copy says so honestly ("resets 24 hours after your first request").
 */
export async function POST(request: Request) {
  const candidate = extractApiKey(request);
  if (!candidate) {
    return NextResponse.json(
      { error: "Missing API key. Send X-API-Key: anvix_live_..." },
      { status: 401 }
    );
  }

  const verified = await verifyApiKey(candidate);
  if (!verified) {
    return NextResponse.json(
      { error: "Invalid or revoked API key." },
      { status: 401 }
    );
  }
  if (!verified.scopes.includes("chat")) {
    return NextResponse.json(
      { error: "This API key does not have the chat scope." },
      { status: 403 }
    );
  }

  // Per-key per-minute limit.
  const minute = rateLimit(
    `apikey:${verified.keyId}:min`,
    verified.rateLimitPerMin,
    60_000
  );
  if (!minute.ok) {
    return NextResponse.json(
      {
        error: "Too many requests for this API key. Slow down and try again.",
        retryAfterSeconds: minute.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(minute.retryAfterSeconds) },
      }
    );
  }

  // Audit 2026-12-31 L5: validate the body/prompt BEFORE consuming
  // the daily + global allowances, so malformed requests do not
  // burn the key's daily cap. The per-minute limit above stays
  // first as the abuse bound on key-verification hammering.
  let body: { prompt?: unknown };
  try {
    body = (await request.json()) as { prompt?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return NextResponse.json({ error: "Prompt is required." }, { status: 400 });
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return NextResponse.json(
      { error: `Prompt must be at most ${MAX_PROMPT_CHARS} characters.` },
      { status: 400 }
    );
  }

  // Per-key hard daily cap.
  const day = rateLimit(
    `apikey:${verified.keyId}:day`,
    verified.dailyCap,
    86_400_000
  );
  if (!day.ok) {
    return NextResponse.json(
      {
        error:
          "This API key has used its daily allowance. It resets 24 hours after your first request.",
        retryAfterSeconds: day.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(day.retryAfterSeconds) },
      }
    );
  }

  // Global ceiling: every key shares one Gemini key, so the whole public
  // API together cannot burn the day's quota.
  const global = rateLimit(
    "public-api:global:day",
    PUBLIC_API_GLOBAL_DAILY_CAP,
    86_400_000
  );
  if (!global.ok) {
    return NextResponse.json(
      {
        error:
          "The public API has used its shared daily allowance. It resets 24 hours after the first request in the window.",
        retryAfterSeconds: global.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(global.retryAfterSeconds) },
      }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "The AI service is not configured on this deployment." },
      { status: 503 }
    );
  }

  // A-P2-5: record this public-API call into the key owner's own
  // meter (chat scope), like a first-party chat send — attempts
  // semantic (A-P2-4): after validation + key resolution, before
  // the model call, so a failed provider call still counts.
  recordUsage("chat", `user:${verified.userId}`);
  flushUsageInBackground(request);

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: CHAT_MODEL_ID });
    const result = await model.generateContent(prompt);
    return NextResponse.json({
      reply: result.response.text(),
      model: CHAT_MODEL_ID,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Chat failed.";
    const quota = /quota|429|resource.?exhausted/i.test(message);
    return NextResponse.json(
      {
        error: quota
          ? "The AI service is busy right now. Please try again shortly."
          : "Chat failed. Please try again.",
      },
      { status: quota ? 503 : 502 }
    );
  }
}
