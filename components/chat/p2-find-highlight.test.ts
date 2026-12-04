import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-9: assistant (Markdown) answers highlight find matches inline.
// The plugin itself is covered end-to-end through the real pipeline
// in lib/markdown/find-highlight.test.ts; these pin the wiring —
// the bubble passes the query into the markdown renderer, and the
// renderer appends the plugin. No jsdom in this suite, so — like the
// P6 sidebar-load test — these pin the mechanism the live check
// verifies (open find, type a word in an assistant answer, the match
// renders in <mark> alongside the gold ring).
const bubble = readFileSync(
  new URL("./ChatMessageBubble.tsx", import.meta.url),
  "utf8"
);
const markdownContent = readFileSync(
  new URL("./MarkdownContent.tsx", import.meta.url),
  "utf8"
);

test("P2-9: the bubble passes the find query into the markdown renderer", () => {
  assert.ok(
    bubble.includes("findQuery={findQuery}"),
    "the completed-assistant branch must pass findQuery to MarkdownContent"
  );
  assert.ok(
    markdownContent.includes("findQuery?: string;"),
    "MarkdownContent must accept a findQuery prop"
  );
});

test("P2-9: MarkdownContent appends the highlight plugin for a query", () => {
  assert.ok(
    markdownContent.includes("rehypeFindHighlight"),
    "MarkdownContent must import the highlight plugin"
  );
  assert.ok(
    markdownContent.includes(
      "[...(markdownRehypePlugins ?? []), rehypeFindHighlight(query)]"
    ),
    "the plugin must run after the existing rehype plugins (after rehype-katex, so math is already KaTeX output)"
  );
  assert.ok(
    markdownContent.includes("rehypePlugins={rehypePlugins}"),
    "ReactMarkdown must receive the memoised plugin list"
  );
});

test("P2-9: the streaming plain-text branch highlights too", () => {
  assert.ok(
    bubble.includes("highlightFindMatches(displayText, findQuery)"),
    "a still-streaming assistant answer is plain text, so its matches must <mark> like user text"
  );
});

test("P2-9: the gold ring stays on the active match's message", () => {
  assert.ok(
    bubble.includes('ring-2 ring-[#D4AF37]'),
    "the active-match gold ring must survive the <mark> change"
  );
});

test("P2-9: the follow-up comment is gone", () => {
  assert.ok(
    !bubble.includes("no inline highlight there (follow-up)"),
    "the stale follow-up note must not survive the fix"
  );
});
