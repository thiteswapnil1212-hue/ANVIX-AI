import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";

import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
  sanitizeMathDelimiters,
} from "./math.ts";

/**
 * Render markdown through the exact pipeline the chat bubble uses
 * (sanitize + same remark/rehype arrays, same ReactMarkdown
 * component), without a DOM: renderToStaticMarkup needs none.
 */
function renderMarkdown(content: string): string {
  return renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      {
        remarkPlugins: markdownRemarkPlugins,
        rehypePlugins: markdownRehypePlugins,
      },
      sanitizeMathDelimiters(content)
    )
  );
}

test("inline math renders with KaTeX", () => {
  const html = renderMarkdown("The equation $E = mc^2$ is famous.");
  assert.match(html, /class="katex"/);
  assert.doesNotMatch(html, /\$E = mc\^2\$/);
});

test("display math renders, including \\text, \\rightarrow and subscripts", () => {
  // The exact live case: $$...$$ mid-sentence renders as KaTeX
  // (inline-style span — a display block needs the fence on its own
  // lines), with no raw $$ left visible.
  const html = renderMarkdown(
    "The Simple Equation: $$\\text{Sunlight} + \\text{Water} + \\text{Carbon Dioxide} \\rightarrow \\text{Glucose} + \\text{Oxygen}$$"
  );
  assert.match(html, /class="katex"/);
  assert.match(html, /Sunlight/);
  assert.match(html, /Glucose/);
  assert.doesNotMatch(html, /\$\$/);
});

test("$$ on its own lines renders as a display block", () => {
  // Display math needs the fence form (opening $$ alone on its
  // line); a single-line $$...$$ is inline math.
  const html = renderMarkdown(
    "Before:\n\n$$\nx^2 + y^2 = z^2\n$$\n\nAfter."
  );
  assert.match(html, /katex-display/);
  assert.doesNotMatch(html, /\$\$/);
});

test("subscripts render as math, not literal text", () => {
  const html = renderMarkdown("Water is $H_2O$ and carbon dioxide is $CO_2$.");
  assert.match(html, /class="katex"/);
  assert.doesNotMatch(html, /\$H_2O\$/);
  assert.doesNotMatch(html, /\$CO_2\$/);
});

test("a $ inside a code fence stays literal code", () => {
  const html = renderMarkdown(
    "```bash\necho $HOME\nconst price = `$5`;\n```"
  );
  assert.doesNotMatch(html, /class="katex"/);
  assert.match(html, /\$HOME/);
  assert.match(html, /\$5/);
});

test("a $ inside inline code stays literal", () => {
  const html = renderMarkdown("Run `echo $HOME` to see your home.");
  assert.doesNotMatch(html, /class="katex"/);
  assert.match(html, /\$HOME/);
});

test("a $ in ordinary prose does not break rendering", () => {
  const single = renderMarkdown("It costs $5.");
  assert.doesNotMatch(single, /class="katex"/);
  assert.match(single, /\$5/);
});

test("two $ amounts in one sentence stay literal prices", () => {
  // Was a known limitation: "$5 and $10" paired the two $ signs as
  // math, swallowing "5 and " into KaTeX. A $ followed by a digit is
  // currency, never a math opener, so both amounts stay literal.
  const pair = renderMarkdown("It costs $5 and $10 total.");
  assert.doesNotMatch(pair, /class="katex"/);
  assert.match(pair, /\$5 and \$10 total\./);
});

test("a $ in prose next to a code span stays literal", () => {
  // The $5 used to open math and swallow the code span's backtick;
  // now the price is literal and the code span renders as code.
  const html = renderMarkdown("The price is $5 and `echo $HOME` works.");
  assert.doesNotMatch(html, /class="katex"/);
  assert.match(html, /\$5/);
  assert.match(html, /\$HOME/);
});

test("malformed math does not throw or break the reply", () => {
  const html = renderMarkdown("Broken: $\\notacommand{ and then some text.");
  assert.match(html, /and then some text/);
});

test("a stray $ never swallows prose into math (live Deep trap case)", () => {
  // The exact live failure: the answer opened with a stray $ before
  // "Let", which shifted every later pairing — "Let the ball cost "
  // and "dollars; then the bat costs " landed in math nodes and
  // rendered as "Lettheballcostx … thenthebatcosts x+1.00". The stray
  // $ is now literal, the prose keeps its spaces, and only the real
  // $x$ / $x + 1.00$ spans render as math.
  const html = renderMarkdown(
    "$Let the ball cost $x$ dollars; then the bat costs $x + 1.00$"
  );
  assert.match(html, /<p>\$Let the ball cost <span class="katex"/);
  assert.match(html, /dollars; then the bat costs <span class="katex"/);
  assert.doesNotMatch(html, /Lettheballcost/);
  assert.doesNotMatch(html, /thenthebatcosts/);
});

test("a currency $ never shifts the pairing of later math", () => {
  // "$1.10" opened math and swallowed "1.10. Let the ball cost "
  // into KaTeX. The currency $ is now literal and the sentence's
  // real math renders.
  const html = renderMarkdown(
    "The total is $1.10. Let the ball cost $x$ dollars; then the bat costs $x + 1.00$."
  );
  assert.match(html, /The total is \$1\.10\. Let the ball cost <span class="katex"/);
  assert.match(html, /dollars; then the bat costs <span class="katex"/);
  assert.doesNotMatch(html, /1\.10\.Lettheballcost/);
});

test("inline math followed by prose plus a trailing unmatched $", () => {
  // The trailing $ has no close, so it renders literally instead of
  // eating the rest of the text; the prose before it keeps its
  // spaces and the real math still renders.
  const html = renderMarkdown(
    "Let the ball cost $x$ dollars; then the bat costs $x + 1.00$. The ball costs 5 cents. $"
  );
  assert.match(html, /Let the ball cost <span class="katex"/);
  assert.match(html, /The ball costs 5 cents\. \$<\/p>/);
  assert.doesNotMatch(html, /thenthebatcosts/);
});

test("an empty $$ pair renders literally, not as empty math", () => {
  const html = renderMarkdown("Empty $$ $$ here.");
  assert.doesNotMatch(html, /class="katex"/);
  assert.match(html, /\$\$ \$\$/);
});

test("a $ inside a link URL is untouched and nearby math still renders", () => {
  const html = renderMarkdown(
    "See [this](https://example.com/a$b) and $x$ here."
  );
  assert.match(html, /href="https:\/\/example\.com\/a\$b"/);
  assert.match(html, /class="katex"/);
});
