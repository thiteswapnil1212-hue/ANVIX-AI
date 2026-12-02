import { NextResponse } from "next/server";

import { parseFollowUps } from "@/lib/chat/parse-followups";
import { generateShortText } from "@/lib/gemini/generate-text";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getAuthedCaller } from "@/lib/supabase/server-user.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/followups — 3 short suggested next prompts for an
 * answer the user just got (Wave 2).
 *
 * On-demand ONLY: the client calls this when the user taps
 * "Suggest follow-ups", never automatically after a reply — an
 * auto-run would be +1 Gemini call per reply on the shared key.
 * No DB, no memory write; the suggestions are transient UI state.
 *
 * Body: { question, answer } — the question that was asked and the
 * answer that landed. Both are capped (the answer is truncated to
 * 4000 chars) so a long answer cannot balloon the prompt.
 * Response: { followUps: string[] } — [] on any failure or garbage
 * model reply (no chips, never an error to the user).
 */

const MAX_QUESTION_LENGTH = 500;
const MAX_ANSWER_LENGTH = 4000;

function followupsError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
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
  const question =
    typeof record.question === "string" ? record.question.trim() : "";
  const answer =
    typeof record.answer === "string" ? record.answer.trim() : "";
  if (!question || !answer) {
    return followupsError(400, "Send a JSON body with question and answer.");
  }

  let followUps: string[] = [];
  try {
    const raw = await generateShortText(
      process.env.GEMINI_API_KEY ?? "",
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
