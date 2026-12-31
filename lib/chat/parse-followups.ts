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
  // Try each '[' as the start of the array and parse the shortest
  // balanced [...] from there (audit M7): first-'[' to last-']'
  // broke whenever surrounding prose contained brackets.
  for (let start = raw.indexOf("["); start !== -1; start = raw.indexOf("[", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < raw.length; index++) {
      const char = raw[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "[") depth += 1;
      else if (char === "]") {
        depth -= 1;
        if (depth === 0) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw.slice(start, index + 1)) as unknown;
          } catch {
            break;
          }
          if (!Array.isArray(parsed)) break;
          const kept: string[] = [];
          const seen = new Set<string>();
          for (const item of parsed) {
            if (typeof item !== "string") continue;
            const trimmed = item.trim();
            if (
              trimmed.length < MIN_FOLLOW_UP_LENGTH ||
              trimmed.length > MAX_FOLLOW_UP_LENGTH
            ) {
              continue;
            }
            const key = trimmed.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            kept.push(trimmed);
            if (kept.length >= MAX_FOLLOW_UPS) break;
          }
          if (kept.length > 0) return kept;
          break;
        }
      }
    }
  }
  return [];
}
