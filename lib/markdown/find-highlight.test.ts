import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";

import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
} from "./math.ts";
import { rehypeFindHighlight } from "./find-highlight.ts";

/**
 * P2-9: assistant (Markdown) answers highlight find matches inline
 * with <mark>, the same gold treatment user text already had.
 * Rendered through the exact plugin pipeline the chat bubble uses
 * (same remark/rehype arrays, same ReactMarkdown component), without
 * a DOM: renderToStaticMarkup needs none. The highlight plugin runs
 * after rehype-katex, so math is already KaTeX output when it walks
 * the tree.
 */
function renderMarkdown(content: string, findQuery?: string): string {
  const needle = (findQuery ?? "").trim();
  return renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      {
        remarkPlugins: markdownRemarkPlugins,
        rehypePlugins: needle
          ? [...(markdownRehypePlugins ?? []), rehypeFindHighlight(findQuery ?? "")]
          : markdownRehypePlugins,
      },
      content
    )
  );
}

test("P2-9: a match in assistant prose renders in <mark>", () => {
  const html = renderMarkdown(
    "The quick brown fox jumps over the lazy dog.",
    "fox"
  );
  assert.match(html, /<mark[^>]*>fox<\/mark>/);
  assert.match(html, /quick brown/);
});

test("P2-9: matching is case-insensitive and keeps the original case", () => {
  const html = renderMarkdown("Paris is lovely in Paris in spring.", "paris");
  assert.equal((html.match(/<mark[^>]*>Paris<\/mark>/g) ?? []).length, 2);
});

test("P2-9: multiple matches in one paragraph are all marked", () => {
  const html = renderMarkdown("one two one two one", "one");
  assert.equal((html.match(/<mark[^>]*>one<\/mark>/g) ?? []).length, 3);
});

test("P2-9: matches inside bold, italic and list items are marked", () => {
  const html = renderMarkdown(
    "A **bold fox** and *italic fox*.\n\n- list fox\n- plain",
    "fox"
  );
  assert.equal((html.match(/<mark[^>]*>fox<\/mark>/g) ?? []).length, 3);
  assert.match(html, /<strong>/);
});

test("P2-9: a match inside a link is marked, the link stays intact", () => {
  const html = renderMarkdown("See [the fox guide](https://example.com).", "fox");
  assert.match(html, /<a[^>]*href="https:\/\/example\.com"[^>]*>/);
  assert.match(html, /<mark[^>]*>fox<\/mark>/);
});

test("P2-9: a match inside a code fence is NOT marked", () => {
  const html = renderMarkdown("```js\nconst fox = 1;\n```\n\nA fox outside.", "fox");
  assert.equal((html.match(/<mark[^>]*>fox<\/mark>/g) ?? []).length, 1);
  assert.match(html, /const fox = 1;/);
});

test("P2-9: a match inside inline code is NOT marked", () => {
  const html = renderMarkdown("Run `grep fox` to find the fox.", "fox");
  assert.equal((html.match(/<mark[^>]*>fox<\/mark>/g) ?? []).length, 1);
  assert.match(html, /grep fox/);
});

test("P2-9: a match inside math is NOT marked and the formula stays intact", () => {
  const html = renderMarkdown("The variable $x$ appears twice: $x$.", "x");
  assert.doesNotMatch(html, /<mark/);
  assert.match(html, /class="katex"/);
});

test("P2-9: no query renders no marks and changes nothing", () => {
  const plain = renderMarkdown("A fox and a dog.");
  const empty = renderMarkdown("A fox and a dog.", "   ");
  assert.doesNotMatch(plain, /<mark/);
  assert.equal(empty, plain);
});

test("P2-9: a query with no match renders no marks", () => {
  const html = renderMarkdown("A fox and a dog.", "zebra");
  assert.doesNotMatch(html, /<mark/);
  assert.match(html, /fox/);
});

test("P2-9: the mark keeps the gold treatment, not the browser default", () => {
  const html = renderMarkdown("A fox.", "fox");
  assert.match(html, /<mark class="rounded bg-\[#D4AF37\]\/45 text-inherit">fox<\/mark>/);
});

test("P2-9: a query cannot inject markup", () => {
  const html = renderMarkdown("A <b>bold</b> fox.", "<b>");
  assert.doesNotMatch(html, /<mark/);
  assert.doesNotMatch(html, /<b>bold<\/b>/);
});
