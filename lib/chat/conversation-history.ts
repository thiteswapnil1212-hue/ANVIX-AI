/**
 * Conversation history for /api/chat (memory-fix lane, 2026-11-28).
 *
 * The bug: the client sent ONLY the latest prompt and the route
 * accepted ONLY a prompt, so every request was a single-shot
 * `generateContentStream(prompt)` — the model saw one turn per
 * request and remembered nothing, not even the previous turn in the
 * same chat. Live-proved 2026-11-28: "My favourite colour is teal,
 * remember this" → "Got it! ... I'll keep that in mind!" followed
 * immediately by "What is my favourite colour?" → "How could I
 * possibly know that without you telling me?"
 *
 * The fix: the client sends the current conversation's prior turns
 * (the history lives in the store, the client already has it) and
 * the server uses them as the model's context. This is IN-conversation
 * memory only. The cross-conversation memory v2 (lib/memory.ts,
 * `memories` table) stays signed-in-only by design — a signed-out
 * caller has no user id to attach facts to, and the wall means there
 * is no signed-out caller anymore.
 *
 * Quota guardrails (an unbounded history is a quota hole):
 * - Last 10 turns (20 messages) at most.
 * - 4,000 chars per message, 12,000 chars total (oldest dropped).
 * - Assistant artifact fences are replaced by a one-line placeholder
 *   — a full HTML document must never ride along as "context".
 * - Gemini `contents` must alternate user/model roles and start with
 *   a user turn: same-role runs are merged, a leading assistant turn
 *   is dropped, and the current prompt merges into a trailing user
 *   turn instead of breaking alternation.
 *
 * This module is pure logic so it is unit-testable without Gemini,
 * Groq, or Supabase.
 */

export type ChatHistoryTurn = {
  role: "user" | "assistant";
  content: string;
};

/** Last this many turns (a turn = one user + one assistant message). */
export const MAX_HISTORY_TURNS = 10;
export const MAX_HISTORY_MESSAGES = MAX_HISTORY_TURNS * 2;
/** Longest single history message worth sending. */
export const MAX_HISTORY_MESSAGE_CHARS = 4000;
/** Longest whole history worth sending. */
export const MAX_HISTORY_TOTAL_CHARS = 12000;

const INTERRUPTED_NOTE = "[Response interrupted. Please try again.]";

/**
 * Clean one history message's text: artifact fences become a short
 * placeholder (the title is kept when the fence carries one), the
 * interruption note is dropped. Plain prose and code blocks are kept
 * — only the artifact document is too large to send back.
 */
export function cleanHistoryContent(content: string): string {
  let cleaned = content;
  // Closed artifact fence: replace the whole block with a placeholder.
  cleaned = cleaned.replace(
    /```artifact[^\n]*\n?[\s\S]*?```/g,
    (fence) => {
      const title = /title="([^"]*)"/.exec(fence)?.[1];
      return title
        ? ` [Shared an HTML artifact: ${title}] `
        : " [Shared an HTML artifact] ";
    }
  );
  // Unterminated artifact fence (stream cut off inside the document):
  // everything from the opener on is artifact bytes, not prose.
  cleaned = cleaned.replace(
    /```artifact[^\n]*[\s\S]*$/g,
    " [Shared an HTML artifact] "
  );
  cleaned = cleaned.replaceAll(INTERRUPTED_NOTE, " ");
  return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * Normalise raw turns into a sendable history: drop empties, clean,
 * merge same-role runs (Gemini alternation), drop a leading
 * assistant turn, cap to the last MAX_HISTORY_MESSAGES, then cap the
 * total chars by dropping the oldest turns (re-checking the leading
 * role after the drop).
 */
export function normalizeHistoryTurns(
  turns: ChatHistoryTurn[]
): ChatHistoryTurn[] {
  const cleaned: ChatHistoryTurn[] = [];
  // Bound the work before cleaning (audit M9): only the recent
  // tail can survive the caps anyway, and each message is sliced
  // before the regex cleaning so a huge array/message is never
  // fully processed per request.
  for (const turn of turns.slice(-MAX_HISTORY_MESSAGES * 2)) {
    if (turn.role !== "user" && turn.role !== "assistant") continue;
    const content = cleanHistoryContent(
      turn.content.slice(0, MAX_HISTORY_TOTAL_CHARS)
    )
      .slice(0, MAX_HISTORY_MESSAGE_CHARS)
      .trim();
    if (!content) continue;
    const last = cleaned[cleaned.length - 1];
    if (last && last.role === turn.role) {
      last.content = `${last.content}\n\n${content}`.slice(
        0,
        MAX_HISTORY_MESSAGE_CHARS
      );
    } else {
      cleaned.push({ role: turn.role, content });
    }
  }

  while (cleaned.length > 0 && cleaned[0].role !== "user") {
    cleaned.shift();
  }

  const capped = cleaned.slice(-MAX_HISTORY_MESSAGES);

  let total = capped.reduce((sum, turn) => sum + turn.content.length, 0);
  while (capped.length > 0 && total > MAX_HISTORY_TOTAL_CHARS) {
    const dropped = capped.shift();
    if (dropped) total -= dropped.content.length;
  }
  while (capped.length > 0 && capped[0].role !== "user") {
    capped.shift();
  }
  return capped;
}

/**
 * Client side: build the history to send from the conversation's
 * messages so far (prior turns only — the caller passes the messages
 * BEFORE the just-sent prompt, so the current turn is not duplicated).
 * Accepts the stored message shape ({ role, content } plus anything
 * else); thinking, sources and attachments are never sent.
 */
export function buildHistoryForRequest(
  messages: { role: "user" | "assistant"; content: string }[]
): ChatHistoryTurn[] {
  return normalizeHistoryTurns(
    messages.map((message) => ({
      role: message.role,
      content: message.content,
    }))
  );
}

/**
 * Server side: validate an untrusted `history` request field.
 * Anything malformed yields [] (fail-open — a bad history never
 * fails the chat, it just means no context this turn).
 */
export function parseChatHistory(value: unknown): ChatHistoryTurn[] {
  if (!Array.isArray(value)) return [];
  const turns: ChatHistoryTurn[] = [];
  for (const entry of value.slice(-MAX_HISTORY_MESSAGES * 2)) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const role = record.role;
    const content = record.content;
    if (
      (role === "user" || role === "assistant") &&
      typeof content === "string"
    ) {
      turns.push({ role, content });
    }
  }
  return normalizeHistoryTurns(turns);
}

/**
 * Map a normalised history plus the current user turn onto Gemini
 * `contents` (assistant turns become `model` roles). When the history
 * ends with a user turn, the current turn merges into it so the
 * roles still alternate.
 */
export function buildGeminiContents<TPart>(
  history: ChatHistoryTurn[],
  currentUserParts: TPart[],
  textPart: (text: string) => TPart
): { role: "user" | "model"; parts: TPart[] }[] {
  const contents: { role: "user" | "model"; parts: TPart[] }[] =
    history.map((turn) => ({
      role: turn.role === "user" ? "user" : "model",
      parts: [textPart(turn.content)],
    }));
  const last = contents[contents.length - 1];
  if (last && last.role === "user") {
    last.parts = [...last.parts, ...currentUserParts];
  } else {
    contents.push({ role: "user", parts: [...currentUserParts] });
  }
  return contents;
}
