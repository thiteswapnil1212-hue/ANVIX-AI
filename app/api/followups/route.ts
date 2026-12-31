import { NextResponse } from "next/server";

import { resolveCallerApiKey } from "@/lib/byok/key-resolution";
import { parseFollowUps } from "@/lib/chat/parse-followups";
import { generateShortText } from "@/lib/gemini/generate-text";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getAuthedCaller } from "@/lib/supabase/server-user.ts";
import { recordUsage } from "@/lib/usage/meter";
import { flushUsageInBackground } from "@/lib/usage/server-flush";
import { enforceDailyAllowance } from "../_lib/daily-allowance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/followups — 3 short suggested next prompts for an
 * answer the user just got (Wave 2).
 *
 * On-demand ONLY: the client calls this when the user taps
 * "Suggest follow-ups", never automatically after a reply — an
 * auto-run would be +1 Gemini call per reply on the shared key.
 * No memory write; the suggestions are transient UI state.
 *
 * Body: { conversationId, messageId, useOwnKey } — preferred.
 * The question/answer text is loaded from the caller's OWN stored
 * messages (audit M7): client-supplied text is not trusted when
 * the stored row exists, so this route cannot be used as a
 * free-form generation endpoint with arbitrary text. When the
 * stored row is not there yet (the reply's cloud sync is still in
 * its debounce window) or an older client sends
 * { question, answer } directly, the client text is used under
 * the same caps + rate limit — that transitional path is the
 * documented remainder of M7, bounded by auth, 10/min, the caps
 * below, BYOK resolution, and the daily chat allowance.
 *
 * Key: same BYOK resolution as chat — the caller's own key when
 * they asked for it and one is stored, else the shared key.
 * Shared-key calls count against (and are enforced by) the daily
 * chat allowance; own-key calls are exempt.
 *
 * Response: { followUps: string[] } — [] on model failure or
 * garbage model reply (no chips, never an error to the user).
 * Auth/validation/allowance failures keep their honest statuses.
 */

const MAX_QUESTION_LENGTH = 500;
const MAX_ANSWER_LENGTH = 4000;

function followupsError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message, followUps: [] }, { status });
}

interface StoredTurn {
  question: string;
  answer: string;
}

/**
 * Load the answer + the user message before it from the caller's
 * own stored rows. Returns null when the row is absent (not yet
 * synced), not the caller's, not an assistant message, or the
 * read fails — the caller then falls back to capped client text.
 */
async function loadStoredTurn(
  caller: NonNullable<Awaited<ReturnType<typeof getAuthedCaller>>>,
  conversationId: string,
  messageId: string
): Promise<StoredTurn | null> {
  try {
    const { data: answerRow, error } = await caller.client
      .from("messages")
      .select("role, content, created_at")
      .eq("id", messageId)
      .eq("conversation_id", conversationId)
      .eq("user_id", caller.userId)
      .maybeSingle();
    const answer = answerRow as {
      role?: unknown;
      content?: unknown;
      created_at?: unknown;
    } | null;
    if (
      error ||
      !answer ||
      answer.role !== "assistant" ||
      typeof answer.content !== "string" ||
      !answer.content.trim() ||
      typeof answer.created_at !== "string"
    ) {
      return null;
    }
    const { data: priorRows, error: priorError } = await caller.client
      .from("messages")
      .select("role, content")
      .eq("conversation_id", conversationId)
      .eq("user_id", caller.userId)
      .or(
        `created_at.lt.${answer.created_at},and(created_at.eq.${answer.created_at},id.lt.${messageId})`
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(5);
    if (priorError || !Array.isArray(priorRows)) return null;
    const questionRow = (
      priorRows as Array<{ role?: unknown; content?: unknown }>
    ).find(
      (row) =>
        row.role === "user" &&
        typeof row.content === "string" &&
        row.content.trim()
    );
    if (!questionRow) return null;
    return {
      question: String(questionRow.content),
      answer: answer.content,
    };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, "followups", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return followupsError(401, "Sign in to get follow-up suggestions.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return followupsError(400, "Send a JSON body with question and answer.");
  }
  const record = (body ?? {}) as Record<string, unknown>;
  const conversationId =
    typeof record.conversationId === "string"
      ? record.conversationId.trim()
      : "";
  const messageId =
    typeof record.messageId === "string" ? record.messageId.trim() : "";
  let question =
    typeof record.question === "string" ? record.question.trim() : "";
  let answer =
    typeof record.answer === "string" ? record.answer.trim() : "";

  // Bind to the stored message when it exists (M7): stored text
  // wins over anything the client sent.
  if (conversationId && messageId) {
    const stored = await loadStoredTurn(caller, conversationId, messageId);
    if (stored) {
      question = stored.question.trim();
      answer = stored.answer.trim();
    }
  }
  if (!question || !answer) {
    return followupsError(400, "Send a JSON body with question and answer.");
  }

  // BYOK, same as chat (M7): own key when asked + stored, else
  // shared. The client only sends the boolean flag.
  const resolvedKey = await resolveCallerApiKey(request, {
    useOwnKey: record.useOwnKey === true,
    sharedKey: process.env.GEMINI_API_KEY,
    verifiedUserId: caller.userId,
  });
  if (!resolvedKey.key) {
    return NextResponse.json({ followUps: [] });
  }

  // Shared-key calls are enforced by + counted in the daily chat
  // allowance (audit U1); own-key calls are exempt.
  if (resolvedKey.source !== "byok") {
    const overAllowance = await enforceDailyAllowance(
      caller.client,
      caller.userId,
      "chat",
      { extraBody: { followUps: [] } }
    );
    if (overAllowance) return overAllowance;
    recordUsage("chat", `user:${caller.userId}`);
    flushUsageInBackground(request);
  }

  let followUps: string[] = [];
  try {
    const raw = await generateShortText(
      resolvedKey.key,
      `Suggest 3 short follow-up questions a user might ask next about this answer. Reply with a JSON array of 3 strings, nothing else.\n\nQuestion: ${question.slice(0, MAX_QUESTION_LENGTH)}\n\nAnswer: ${answer.slice(0, MAX_ANSWER_LENGTH)}`
    );
    followUps = parseFollowUps(raw);
  } catch (error) {
    // No chips, never an error: follow-ups are a nice-to-have.
    console.error("Follow-up suggestions failed:", error);
    followUps = [];
  }

  return NextResponse.json({ followUps });
}
