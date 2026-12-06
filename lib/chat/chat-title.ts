/**
 * Chat titles, built from the first user prompt.
 *
 * Moved verbatim from `components/chat/ChatLayout.tsx` (Q3 Images):
 * the builder is pure, so it lives here where the node test runner
 * can import it — ChatLayout itself is not importable under
 * `node --experimental-strip-types`.
 *
 * Image chats get one extra step (`buildImageChatTitle`): the prompt
 * is de-duplicated before titling. QA (2026-12-04) found an image
 * chat whose sidebar row read the prompt twice — "a simple image of
 * a red bicycle a simple image of a red bicycle" — because the title
 * setter and the preview both carried the full prompt. The title
 * must contain the prompt text once, not twice; non-image chats keep
 * the plain builder and are untouched.
 */

/**
 * Collapse whitespace and shorten to the 32-char sidebar title.
 * The cut is at a word boundary, never mid-word: a mid-word cut
 * ("sem amd") becomes a fake topic word when the title feeds the
 * dynamic chips (A4 item 13). A single word longer than 32 chars
 * has no boundary to cut at, so it is cut hard.
 */
export function generateChatTitle(value: string): string {
  const cleaned = value.replace(/\s+/g, " ").trim();

  if (!cleaned) {
    return "New chat";
  }

  if (cleaned.length <= 32) {
    return cleaned;
  }

  // The head already ends on a word boundary when the next
  // character is a space — keep the fitting word. Otherwise back
  // off to the last space inside the head.
  const head = cleaned.slice(0, 32);
  if (cleaned[32] === " ") {
    return `${head}...`;
  }
  const lastSpace = head.lastIndexOf(" ");
  const cut = lastSpace > 0 ? head.slice(0, lastSpace) : head;
  return `${cut}...`;
}

/**
 * Collapse a value that is exactly two copies of the same text
 * (separated by whitespace) into one copy. Anything else — a single
 * prompt, an odd word count, two different halves — is returned
 * unchanged.
 *
 * Word-based, so doubled prompts with different spacing still
 * collapse ("a  red  bicycle a red bicycle" -> "a red bicycle").
 */
export function dedupeRepeatedPrompt(value: string): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  const words = cleaned ? cleaned.split(" ") : [];
  if (words.length < 2 || words.length % 2 !== 0) return cleaned;
  const half = words.length / 2;
  const first = words.slice(0, half).join(" ");
  const second = words.slice(half).join(" ");
  return first === second ? first : cleaned;
}

/**
 * Title for a chat started by image generation: the prompt,
 * de-duplicated, then titled exactly like any other chat. A doubled
 * prompt can never produce a doubled title.
 */
export function buildImageChatTitle(prompt: string): string {
  return generateChatTitle(dedupeRepeatedPrompt(prompt));
}
