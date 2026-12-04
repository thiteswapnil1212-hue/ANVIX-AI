/**
 * In-chat find (Wave 2 filler) — pure per-message search.
 *
 * Sidebar search (`searchChats`) finds WHICH chat; this finds WHERE
 * in the open conversation. One query, case-insensitive, matched
 * against each message's plain content (assistant Markdown is
 * searched as its source text — the match lands the row, the active
 * row gets a gold ring, and every visible match renders in `<mark>`
 * (P2-9: user text directly, assistant Markdown via the
 * rehypeFindHighlight plugin; code and math excluded).
 *
 * A "match" is one occurrence of the query inside one message.
 * `findMatches` returns per-message counts in message order;
 * `flattenMatches` turns them into one ordered list of
 * `{ messageIndex, matchIndexInMessage }` for next/prev; the
 * navigation helpers wrap around.
 */

export interface MessageMatch {
  messageId: string;
  messageIndex: number;
  count: number;
}

export interface FlatMatch {
  messageIndex: number;
  matchIndexInMessage: number;
}

export interface FindableMessage {
  id: string;
  content: string;
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return count;
    count += 1;
    from = at + needle.length;
  }
}

/** Per-message match counts, in message order. Empty query → []. */
export function findMatches(
  messages: FindableMessage[],
  query: string
): MessageMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: MessageMatch[] = [];
  messages.forEach((message, messageIndex) => {
    const count = countOccurrences(
      message.content.toLowerCase(),
      needle
    );
    if (count > 0) {
      matches.push({ messageId: message.id, messageIndex, count });
    }
  });
  return matches;
}

/** Total match count across all messages. */
export function totalMatches(matches: MessageMatch[]): number {
  return matches.reduce((sum, match) => sum + match.count, 0);
}

/** One ordered list of every match, for next/prev navigation. */
export function flattenMatches(matches: MessageMatch[]): FlatMatch[] {
  const flat: FlatMatch[] = [];
  for (const match of matches) {
    for (let i = 0; i < match.count; i++) {
      flat.push({ messageIndex: match.messageIndex, matchIndexInMessage: i });
    }
  }
  return flat;
}

/** Next match index, wrapping to the first match. -1 when no matches. */
export function nextMatchIndex(
  current: number,
  total: number
): number {
  if (total <= 0) return -1;
  return (current + 1) % total;
}

/** Previous match index, wrapping to the last match. -1 when no matches. */
export function prevMatchIndex(
  current: number,
  total: number
): number {
  if (total <= 0) return -1;
  return (current - 1 + total) % total;
}
