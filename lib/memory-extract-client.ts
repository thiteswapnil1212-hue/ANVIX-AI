import { getAuthHeaders } from "./api/auth-headers.ts";
import { shouldExtractOnClose } from "./memory.ts";

/**
 * Client side of memory extraction (audit 2026-12-31, Lane B/D
 * request): one fire-and-forget POST to /api/memory/extract with
 * NO retries. The route now answers non-200 on failure with an
 * honest `{extracted, skipped, error}` body; the client must not
 * retry-storm it — a failed extraction is invisible to the user
 * and the next cadence/close trigger is the retry.
 *
 * Dedupe: each (conversation, userTurnCount) pair is attempted at
 * most once per page session, whether it succeeded or not, so a
 * remount/close handler firing twice cannot double-extract.
 */

export interface MemoryExtractMessage {
  role: "user" | "assistant";
  content: string;
}

export interface MemoryExtractDeps {
  fetchFn?: typeof fetch;
  authHeaders?: () => Promise<Record<string, string>>;
}

const attempted = new Set<string>();

/** Test seam: forget which extractions were attempted. */
export function resetMemoryExtractAttempts(): void {
  attempted.clear();
}

export async function requestMemoryExtraction(
  input: {
    conversationId: string;
    userTurnCount: number;
    messages: MemoryExtractMessage[];
    /** Send with keepalive (page hide/close) so it survives unload. */
    keepalive?: boolean;
  },
  deps: MemoryExtractDeps = {}
): Promise<{ ok: boolean; status: number | null; skipped: boolean }> {
  const key = `${input.conversationId}:${input.userTurnCount}`;
  if (attempted.has(key)) return { ok: false, status: null, skipped: true };
  attempted.add(key);
  try {
    const response = await (deps.fetchFn ?? fetch)("/api/memory/extract", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(await (deps.authHeaders ?? getAuthHeaders)()),
      },
      body: JSON.stringify({
        conversationId: input.conversationId,
        messages: input.messages.slice(-10),
      }),
      ...(input.keepalive ? { keepalive: true } : {}),
    });
    // Body is deliberately not retried on: non-200 is final here.
    return { ok: response.ok, status: response.status, skipped: false };
  } catch {
    return { ok: false, status: null, skipped: false };
  }
}

/**
 * Extract-on-close (audit M1): chats under the 6-turn cadence never
 * extracted. On close/hide, extract once if at least 2 user turns
 * are unextracted. Returns null when the gate says no.
 */
export async function extractMemoriesOnClose(
  input: {
    conversationId: string;
    userTurnCount: number;
    lastExtractedTurnCount: number | null;
    messages: MemoryExtractMessage[];
  },
  deps: MemoryExtractDeps = {}
): Promise<{ ok: boolean; status: number | null; skipped: boolean } | null> {
  if (
    !shouldExtractOnClose(input.userTurnCount, input.lastExtractedTurnCount)
  ) {
    return null;
  }
  return requestMemoryExtraction(
    {
      conversationId: input.conversationId,
      userTurnCount: input.userTurnCount,
      messages: input.messages,
      keepalive: true,
    },
    deps
  );
}
