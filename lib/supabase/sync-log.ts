/**
 * Structured sync-failure logging (audit 2026-12-31, Lane B/C
 * request): cloud sync runs browser -> Supabase directly, so there
 * is no server route to log from — failures only ever reached the
 * browser console as unstructured warnings. This is the one home
 * for those logs: a single JSON line with a context label, the
 * error's code + truncated message, and a short hash of the user
 * id when the caller knows it (never the raw id, never message
 * content or other PII — callers must not pass user content as
 * `context`).
 *
 * The hash is a correlation tag, not a security boundary: FNV-1a
 * over the id, hex, 8 chars. It lets one user's repeated failures
 * be grouped in a console capture without printing the id itself.
 */

export function hashSyncUserId(
  userId: string | null | undefined
): string {
  if (!userId) return "anon";
  let hash = 0x811c9dc5;
  for (let i = 0; i < userId.length; i += 1) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function buildSyncLogLine(
  context: string,
  error?: unknown,
  userId?: string | null
): string {
  const detail =
    error instanceof Error
      ? { name: error.name, message: error.message.slice(0, 200) }
      : error && typeof error === "object"
        ? {
            code:
              "code" in error
                ? String(error.code).slice(0, 64)
                : undefined,
            message:
              "message" in error
                ? String(error.message).slice(0, 200)
                : undefined,
          }
        : error !== undefined
          ? { message: String(error).slice(0, 200) }
          : undefined;
  return JSON.stringify({
    level: "warn",
    scope: "cloud-sync",
    context: context.slice(0, 120),
    user: hashSyncUserId(userId),
    ...(detail ? { error: detail } : {}),
  });
}

export function logSyncFailure(
  context: string,
  error?: unknown,
  userId?: string | null
): void {
  console.warn(buildSyncLogLine(context, error, userId));
}
