import { createHash } from "node:crypto";

/**
 * Structured server-side error logging for API routes (audit
 * 2026-12-31: sync/message-adjacent failures were undiagnosable —
 * no server logging anywhere in the sync path; note chat sync itself
 * goes browser -> Supabase directly and has no API route, so this
 * covers the message-adjacent routes that do exist: memory extract,
 * spaces conversations, sandbox, OAuth callbacks).
 *
 * Logs one JSON line: route, a short hash of the user id (never the
 * raw id, never PII/secrets/message content), a context label, and
 * the error's name/code/message truncated. Callers must not pass
 * user content, tokens, or request bodies as `context`.
 */
export function hashUserId(userId: string | null | undefined): string {
  if (!userId) return "anon";
  return createHash("sha256").update(userId).digest("hex").slice(0, 12);
}

export function logApiError(
  route: string,
  userId: string | null | undefined,
  context: string,
  error?: unknown
): void {
  const detail =
    error instanceof Error
      ? { name: error.name, message: error.message.slice(0, 300) }
      : error && typeof error === "object"
        ? {
            code:
              "code" in error ? String(error.code).slice(0, 64) : undefined,
            message:
              "message" in error
                ? String(error.message).slice(0, 300)
                : undefined,
          }
        : error !== undefined
          ? { message: String(error).slice(0, 300) }
          : undefined;
  console.error(
    JSON.stringify({
      level: "error",
      route,
      user: hashUserId(userId),
      context,
      ...(detail ? { error: detail } : {}),
    })
  );
}
