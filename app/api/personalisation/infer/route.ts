/**
 * POST /api/personalisation/infer — background-only model inference
 * (P3). Summarises the caller's own recent chats into open-vocabulary
 * interest labels and stores them on their profile row.
 *
 * NEVER called from the send path: the chat section fires it once
 * per session from the background (see lib/personalisation-profile.ts)
 * and never awaits it for UI. The once-per-day gate lives in
 * lib/personalisation-inference.ts — a second call inside 24h returns
 * the cached labels without touching the model.
 *
 * Auth: the same fail-closed gate as the chat route
 * (`requireAuthedServerContext`) — no valid session, 401. The model
 * is the app's existing cheap Fast-path model (`CHAT_MODEL_ID`,
 * gemini-3.5-flash-lite) via the shared server key only — a
 * background job never spends the caller's own BYOK key. On any
 * failure the core falls back to the deterministic extractor, so
 * this route answers 200 with fallback labels instead of ever
 * throwing at the caller.
 */

import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enforceRateLimit } from "@/lib/rate-limit";
import { resolveCallerApiKey } from "@/lib/byok/key-resolution";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import { normalizeInterestLabels } from "@/lib/personalisation";
import {
  runPersonalisationInference,
  type StoredInferenceProfile,
} from "@/lib/personalisation-inference";
import { CHAT_MODEL_ID } from "@/lib/gemini/model-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The 0022 columns, read tolerantly: null when they are not applied live yet. */
async function readInferenceProfile(
  client: SupabaseClient,
  userId: string
): Promise<StoredInferenceProfile | null> {
  const { data, error } = await client
    .from("profiles")
    .select("inferred_interests, interests_updated_at")
    .eq("id", userId)
    .maybeSingle();

  if (error || !data) {
    // Missing columns (pre-apply) and any other read failure both
    // mean "no stored labels" — the run proceeds, stores nothing.
    return null;
  }

  const labels = Array.isArray(data.inferred_interests)
    ? normalizeInterestLabels(
        data.inferred_interests.filter(
          (entry): entry is string => typeof entry === "string"
        )
      )
    : [];
  return {
    labels,
    updatedAt:
      typeof data.interests_updated_at === "string"
        ? data.interests_updated_at
        : null,
    rowExists: true,
  };
}

export async function POST(request: Request) {
  const limited = await enforceRateLimit(
    request,
    "personalisation-infer",
    10,
    60_000
  );
  if (limited) return limited;

  const authed = await requireAuthedServerContext(request);
  if (authed instanceof Response) return authed;
  const { userId, client } = authed;

  const resolvedKey = await resolveCallerApiKey(request, {
    useOwnKey: false,
    sharedKey: process.env.GEMINI_API_KEY,
    verifiedUserId: userId,
  });

  const result = await runPersonalisationInference({
    readProfile: () => readInferenceProfile(client, userId),
    readMessages: async (limit) => {
      const { data, error } = await client
        .from("messages")
        .select("content")
        .eq("user_id", userId)
        .eq("role", "user")
        .order("created_at", { ascending: false })
        .range(0, limit - 1);
      if (error || !data) return [];
      return data
        .map((row) => row.content)
        .filter((text): text is string => typeof text === "string");
    },
    storeLabels: async (labels, updatedAtIso) => {
      const { error } = await client
        .from("profiles")
        .update({
          inferred_interests: labels,
          interests_updated_at: updatedAtIso,
          updated_at: updatedAtIso,
        })
        .eq("id", userId);
      return !error;
    },
    storeTimestampOnly: async (updatedAtIso) => {
      const { error } = await client
        .from("profiles")
        .update({
          interests_updated_at: updatedAtIso,
          updated_at: updatedAtIso,
        })
        .eq("id", userId);
      return !error;
    },
    generateLabels: resolvedKey.key
      ? async (prompt) => {
          const genai = new GoogleGenerativeAI(resolvedKey.key as string);
          const model = genai.getGenerativeModel({
            model: CHAT_MODEL_ID,
            generationConfig: { maxOutputTokens: 200, temperature: 0.2 },
          });
          const response = await model.generateContent(prompt);
          return response.response.text();
        }
      : null,
  });

  return NextResponse.json({
    labels: result.labels,
    source: result.source,
    cached: result.cached,
    stored: result.stored,
    // P2-8: the server-stamped run time — for a "cached" reply
    // this is when the labels were actually inferred, so the
    // client never stamps its own clock over it.
    updatedAt: result.updatedAt,
    ...(result.reason ? { reason: result.reason } : {}),
  });
}
