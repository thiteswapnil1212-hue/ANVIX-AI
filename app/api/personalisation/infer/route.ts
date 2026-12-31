/**
 * POST /api/personalisation/infer — background-only model inference
 * (P3). Summarises the caller's own recent chats into open-vocabulary
 * interest labels and stores them on their profile row. The same
 * call also proposes up to 3 assistants for the topics in those
 * chats (generated assistants): the prompt asks for one JSON object
 * with labels + proposals, so the assistant step costs no extra
 * model call, and surviving proposals land as origin "generated"
 * `assistants` rows (migration 0024).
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
import { validateAssistantInput } from "@/lib/assistants";
import { enforceRateLimit } from "@/lib/rate-limit";
import { resolveCallerApiKey } from "@/lib/byok/key-resolution";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import { normalizeInterestLabels } from "@/lib/personalisation";
import { isDismissedAssistantExpired } from "@/lib/generated-assistants";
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
    // Concurrent-run guard key (audit P1): inference fails closed
    // without the verified user id.
    userId,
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
    // Generated assistants (0024): the names the user already has
    // (any origin) and the names they dismissed — the core dedupes
    // proposals against both before storing. Either read failing
    // reads as "none known" (pre-migration table/column absent).
    readAssistantNames: async () => {
      const { data, error } = await client
        .from("assistants")
        .select("name")
        .eq("owner_id", userId);
      if (error || !data) return [];
      return (data as { name: unknown }[])
        .map((row) => (typeof row.name === "string" ? row.name : ""))
        .filter((name) => name.length > 0);
    },
    readDismissedAssistantNames: async () => {
      const { data, error } = await client
        .from("dismissed_generated_assistants")
        .select("name, dismissed_at")
        .eq("user_id", userId);
      if (error || !data) return [];
      // Item 40: a dismissal expires after 90 days (dismissed_at
      // is the clock — see lib/generated-assistants.ts), so an old
      // dismissal stops blocking its name. Rows without a
      // timestamp (pre-0024 rows should not exist, but be safe)
      // never expire.
      const now = Date.now();
      return (data as { name: unknown; dismissed_at?: unknown }[])
        .filter(
          (row) =>
            typeof row.dismissed_at !== "string" ||
            !isDismissedAssistantExpired(row.dismissed_at, now)
        )
        .map((row) => (typeof row.name === "string" ? row.name : ""))
        .filter((name) => name.length > 0);
    },
    // Store the surviving proposals as origin "generated" rows, one
    // by one, counting successes. A row is re-validated here (the
    // core already validated it — defence in depth, the table is
    // shared with hand-made assistants). When the 0024 origin
    // column is not applied live yet, every insert fails and zero
    // are stored — deliberately: a proposal stored without its
    // origin could never be shown in "For you" or deduped, so
    // dropping it is safer than storing it unmarked.
    // Item 37: a concurrent run may have stored the same name
    // between this run's dedupe read and this insert — the 0027
    // unique (owner_id, name) index then rejects the row with
    // Postgres 23505. That is a lost race, not a failure: skip
    // the row silently and keep counting the rest, so the run
    // never errors and never surfaces a duplicate-key error.
    // Never upsert here: an upsert would overwrite the other
    // run's row — or a hand-made assistant that happens to share
    // the name — with this run's copy.
    storeGeneratedAssistants: async (proposals) => {
      let stored = 0;
      for (const proposal of proposals) {
        const validated = validateAssistantInput({
          name: proposal.name,
          description: proposal.description,
          instructions: proposal.instructions,
        });
        if (!validated.ok || !validated.value) continue;
        const { error } = await client.from("assistants").insert({
          owner_id: userId,
          name: validated.value.name,
          description: validated.value.description,
          instructions: validated.value.instructions,
          file_ids: [],
          tools_enabled: ["web"],
          mode: null,
          is_public: false,
          origin: "generated",
        });
        if (!error) {
          stored += 1;
        } else if (
          (error as { code?: unknown }).code === "23505"
        ) {
          // Lost the race to a concurrent run — the assistant
          // already exists under this name, which is the outcome
          // the dedupe wanted anyway. Skip it, count nothing.
          continue;
        }
      }
      return stored;
    },
    generateLabels: resolvedKey.key
      ? async (prompt) => {
          const genai = new GoogleGenerativeAI(resolvedKey.key as string);
          const model = genai.getGenerativeModel({
            model: CHAT_MODEL_ID,
            // 200 was enough for a bare labels array; the reply now
            // also carries up to 3 assistant proposals (name +
            // description + 1–2 sentences of instructions each),
            // so the budget grows to 800. The prompt keeps each
            // proposal short, and the parser truncates anything
            // overlong — a clipped reply just parses to fewer
            // proposals, never an error.
            generationConfig: { maxOutputTokens: 800, temperature: 0.2 },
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
    assistantsStored: result.assistants.length,
    // P2-8: the server-stamped run time — for a "cached" reply
    // this is when the labels were actually inferred, so the
    // client never stamps its own clock over it.
    updatedAt: result.updatedAt,
    ...(result.reason ? { reason: result.reason } : {}),
  });
}
