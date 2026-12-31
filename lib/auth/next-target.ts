/**
 * The `?next=` target the auth page returns to after sign-in.
 *
 * AuthGate redirects a signed-out visitor to `/auth?next=<path>`, and
 * the auth page sends them back there on success. The value comes
 * from the URL, so it must be validated: only a same-origin path is
 * ever honoured — an absolute URL, a protocol-relative URL, or a
 * round-trip back to `/auth` itself all fall back to `/chat`.
 */

/** Fallback destination when `next` is missing or unsafe. */
export const DEFAULT_AUTH_NEXT = "/chat";

/**
 * Validate a raw `?next=` value. Returns a same-origin path, or
 * `/chat` when the value is absent, undecodable, or unsafe.
 */
export function resolveAuthNext(
  value: string | null | undefined
): string {
  if (!value) return DEFAULT_AUTH_NEXT;

  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return DEFAULT_AUTH_NEXT;
  }

  // Same-origin path only: must start with "/" but not "//" (a
  // protocol-relative URL would leave the site). Backslashes are
  // rejected anywhere: browsers treat "/\\evil.example" and
  // "\\/evil.example" as protocol-relative (audit 2026-12-31), and
  // control/space chars can smuggle the same past naive checks.
  if (
    !decoded.startsWith("/") ||
    decoded.startsWith("//") ||
    decoded.includes("\\") ||
    /[\u0000-\u0020\u007f]/.test(decoded)
  ) {
    return DEFAULT_AUTH_NEXT;
  }

  // Never bounce back to the auth page itself.
  if (
    decoded === "/auth" ||
    decoded.startsWith("/auth?") ||
    decoded.startsWith("/auth#")
  ) {
    return DEFAULT_AUTH_NEXT;
  }

  return decoded;
}
