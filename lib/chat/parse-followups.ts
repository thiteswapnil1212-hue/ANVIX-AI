/**
 * Follow-up chips (Wave 2) — parse the model's suggestion reply.
 *
 * The route asks Gemini for a JSON array of 3 short follow-up
 * questions. Models pad: prose, code fences, a trailing sentence.
 * This extracts the first `[...]` block, parses it, and keeps only
 * strings of 3–80 characters (trimmed), at most 3. Anything else —
 * garbage, wrong type, wrong length, over-long strings — returns
 * `[]`, which the UI renders as "no chips", never an error.
 */

const MAX_FOLLOW_UPS = 3;
const MIN_FOLLOW_UP_LENGTH = 3;
const MAX_FOLLOW_UP_LENGTH = 80;

export function parseFollowUps(raw: string): string[] {
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1)) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const kept: string[] = [];
  for (const item of parsed) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (
      trimmed.length < MIN_FOLLOW_UP_LENGTH ||
      trimmed.length > MAX_FOLLOW_UP_LENGTH
    ) {
      continue;
    }
    kept.push(trimmed);
    if (kept.length >= MAX_FOLLOW_UPS) break;
  }
  return kept;
}
