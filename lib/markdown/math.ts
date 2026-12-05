import type { ComponentProps } from "react";
import type ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

/**
 * Shared markdown math configuration for assistant replies.
 *
 * One source of truth for the remark/rehype plugins, so the chat
 * bubble (MarkdownContent) and the render tests below use the exact
 * same pipeline. MarkdownContent passes these straight through to
 * ReactMarkdown; the Thinking block shares the component, so it gets
 * math rendering for free.
 *
 * - Inline `$...$` and display `$$...$$`, including `\text{}`,
 *   `\rightarrow`, subscripts and superscripts.
 * - `$` inside code fences / inline code stays literal: remark-math
 *   never parses inside code, so shell variables and template
 *   literals are untouched.
 * - Model output is untrusted prose: `throwOnError: false` renders a
 *   malformed expression as a visible error instead of throwing and
 *   breaking the whole reply; `strict: false` tolerates the loose
 *   LaTeX models routinely emit; `trust: false` (the default) never
 *   allows `\href` / `\url` / `\includegraphics` from model output.
 * - Model output is untrusted prose: `throwOnError: false` renders a
 *   malformed expression as a visible error instead of throwing and
 *   breaking the whole reply; `strict: false` tolerates the loose
 *   LaTeX models routinely emit; `trust: false` (the default) never
 *   allows `\href` / `\url` / `\includegraphics` from model output.
 * - KaTeX CSS loads lazily via `components/chat/KatexStyles.tsx`
 *   (imported dynamically by MarkdownContent only when a reply
 *   renders `.katex` output) — never from the global stylesheet, so
 *   non-math pages fetch no KaTeX assets. The CSS is bundled with
 *   its fonts — no external font CDN.
 *
 * Stray `$` (see `sanitizeMathDelimiters` below): remark-math pairs
 * `$` delimiters purely by position — any `$` opens math, the next
 * `$` closes it, with no check on what follows the opener (digit,
 * space, letter all open) or on the content (plain English words
 * are accepted). One stray `$` — a currency sign (`$1.10`), a
 * leading `$` before a sentence — therefore shifts the pairing of
 * every later `$`: the prose between two wrongly-paired `$` lands
 * in a math node, KaTeX drops its inter-word whitespace, and the
 * reply renders as "Lettheballcostx dollars; thenthebatcosts
 * x+1.00…", with a dangling `$` when the count is odd. The
 * sanitizer below escapes exactly the `$` that cannot open or close
 * a well-formed math span, so remark-math only ever sees valid
 * pairs and stray `$` render as literal text.
 */
export const markdownRemarkPlugins: ComponentProps<
  typeof ReactMarkdown
>["remarkPlugins"] = [remarkMath, remarkGfm];

export const markdownRehypePlugins: ComponentProps<
  typeof ReactMarkdown
>["rehypePlugins"] = [
  [
    rehypeKatex,
    {
      throwOnError: false,
      strict: false,
      trust: false,
    },
  ],
];

function isMathSpace(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isMathDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

/**
 * Escape `$` that cannot belong to a well-formed math span, so
 * remark-math can never swallow prose into math mode.
 *
 * A `$` run is left alone only when it opens/closes a valid span:
 * - inline `$...$`: the opener is not followed by whitespace or a
 *   digit (a digit means currency — `$5`, `$1.10` — never math), the
 *   content is non-empty and neither starts nor ends with
 *   whitespace, and the close is the next single `$` before any
 *   blank line (a `$$` run inside invalidates the pair).
 * - display `$$...$$`: the content is non-empty after trimming, and
 *   the close is the next `$$` before any blank line.
 * - anything else — unmatched `$`, a `$` with no valid close, an
 *   empty `$$ $$` — is escaped to `\$` and renders as literal text.
 *
 * Code is never touched: fenced blocks, inline code spans, link /
 * image destinations and autolinks are copied verbatim (a `\$`
 * inside code would render as a visible backslash, and a `$` in a
 * URL is literal already). Already-escaped `\$` is copied as-is.
 * A run of 3+ `$` is left alone — remark-math handles it or leaves
 * it literal, and models never emit it as math.
 *
 * Deliberately NOT handled: balanced `$...$` around genuinely
 * ambiguous content (`$a and b$` is still math, as on GitHub) — the
 * fix only guarantees a stray `$` can never shift the pairing.
 * Returns the input unchanged when nothing needed escaping.
 */
export function sanitizeMathDelimiters(content: string): string {
  if (!content.includes("$")) return content;

  const length = content.length;
  let out = "";
  let changed = false;
  let index = 0;

  // True when the line ending at `at` is followed by a blank line
  // (only spaces/tabs, then another line ending or end of input) —
  // a math span never crosses one.
  const blankLineAhead = (at: number): boolean => {
    let j = at + 1;
    while (content[j] === " " || content[j] === "\t") j++;
    return (
      j >= length ||
      content[j] === "\n" ||
      (content[j] === "\r" && content[j + 1] === "\n")
    );
  };

  // If a fenced code block opens at `at` (line start, at most 3
  // leading spaces), return the index just past its closing fence
  // line (or EOF when unclosed). Otherwise -1.
  const fencedBlockEnd = (at: number): number => {
    let j = at;
    let spaces = 0;
    while (content[j] === " " && spaces < 4) {
      j++;
      spaces++;
    }
    if (spaces === 4) return -1;
    const marker = content[j];
    if (marker !== "`" && marker !== "~") return -1;
    let run = 0;
    while (content[j + run] === marker) run++;
    if (run < 3) return -1;
    const lineEnd = content.indexOf("\n", j);
    if (lineEnd === -1) return length;
    let k = lineEnd + 1;
    while (k < length) {
      let m = k;
      let leading = 0;
      while (content[m] === " " && leading < 4) {
        m++;
        leading++;
      }
      if (leading < 4 && content[m] === marker) {
        let closing = 0;
        while (content[m + closing] === marker) closing++;
        if (closing >= run) {
          let e = m + closing;
          while (content[e] === " " || content[e] === "\t") e++;
          if (
            e >= length ||
            content[e] === "\n" ||
            (content[e] === "\r" && content[e + 1] === "\n")
          ) {
            const closeEnd = content.indexOf("\n", e);
            return closeEnd === -1 ? length : closeEnd + 1;
          }
        }
      }
      const next = content.indexOf("\n", k);
      if (next === -1) return length;
      k = next + 1;
    }
    return length;
  };

  // If a backtick run opens an inline code span at `at`, return the
  // index just past its closing run of the same length, or -1 when
  // there is no close before a blank line.
  const inlineCodeEnd = (at: number): number => {
    let run = 0;
    while (content[at + run] === "`") run++;
    let j = at + run;
    while (j < length) {
      if (content[j] === "`") {
        let r = 0;
        while (content[j + r] === "`") r++;
        if (r === run) return j + r;
        j += r;
      } else if (content[j] === "\n") {
        if (blankLineAhead(j)) return -1;
        j++;
      } else {
        j++;
      }
    }
    return -1;
  };

  // If `](` opens a link/image destination at `at` (the `]`), return
  // the index just past the matching `)`, or -1. Destinations may
  // contain balanced parens and backslash escapes, but no newline.
  const linkDestinationEnd = (at: number): number => {
    let j = at + 2;
    if (content[j] === "<") {
      const close = content.indexOf(">", j + 1);
      if (close === -1) return -1;
      const inner = content.slice(j + 1, close);
      if (inner.includes("\n") || inner.includes("<")) return -1;
      j = close + 1;
    }
    let depth = 1;
    while (j < length) {
      const ch = content[j];
      if (ch === "\\" && j + 1 < length) {
        j += 2;
        continue;
      }
      if (ch === "\n") return -1;
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) return j + 1;
      }
      j++;
    }
    return -1;
  };

  // If an autolink `<scheme:...>` / `<a@b>` opens at `at`, return
  // the index just past `>`, or -1. Plain `<div>`-style tags and
  // `<a < b>` comparisons are not autolinks and are left to the
  // normal scan.
  const autolinkEnd = (at: number): number => {
    let j = at + 1;
    while (j < length) {
      const ch = content[j];
      if (ch === ">") {
        const inner = content.slice(at + 1, j);
        return inner.length > 0 &&
          (inner.includes(":") || inner.includes("@"))
          ? j + 1
          : -1;
      }
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "<")
        return -1;
      j++;
    }
    return -1;
  };

  // Find the closing single `$` for an inline opener at `from - 1`:
  // the next lone `$` before any blank line whose content is
  // non-empty and has no leading/trailing whitespace. -1 when the
  // opener has no valid close (a `$$` run inside invalidates it).
  const findInlineClose = (from: number): number => {
    let j = from;
    while (j < length) {
      const ch = content[j];
      if (ch === "\\" && j + 1 < length) {
        j += 2;
        continue;
      }
      if (ch === "\n") {
        if (blankLineAhead(j)) return -1;
        j++;
        continue;
      }
      if (ch === "$") {
        let r = 0;
        while (content[j + r] === "$") r++;
        if (r !== 1) return -1;
        const inner = content.slice(from, j);
        if (
          inner.length > 0 &&
          !isMathSpace(inner[0]) &&
          !isMathSpace(inner[inner.length - 1])
        ) {
          return j;
        }
        return -1;
      }
      j++;
    }
    return -1;
  };

  // Find the closing `$$` for a display opener at `from - 2`: the
  // next exactly-two `$` run before any blank line. -1 when none.
  const findDisplayClose = (from: number): number => {
    let j = from;
    while (j < length) {
      const ch = content[j];
      if (ch === "\\" && j + 1 < length) {
        j += 2;
        continue;
      }
      if (ch === "\n") {
        if (blankLineAhead(j)) return -1;
        j++;
        continue;
      }
      if (ch === "$") {
        let r = 0;
        while (content[j + r] === "$") r++;
        if (r === 2) return j;
        j += r;
        continue;
      }
      j++;
    }
    return -1;
  };

  while (index < length) {
    const ch = content[index];

    // Fenced code block (line start only).
    if (index === 0 || content[index - 1] === "\n") {
      const end = fencedBlockEnd(index);
      if (end !== -1) {
        out += content.slice(index, end);
        index = end;
        continue;
      }
    }

    // Inline code span.
    if (ch === "`") {
      const end = inlineCodeEnd(index);
      if (end !== -1) {
        out += content.slice(index, end);
        index = end;
        continue;
      }
      out += ch;
      index++;
      continue;
    }

    // Link / image destination: copy `](...)` verbatim.
    if (ch === "]" && content[index + 1] === "(") {
      const end = linkDestinationEnd(index);
      if (end !== -1) {
        out += content.slice(index, end);
        index = end;
        continue;
      }
      out += ch;
      index++;
      continue;
    }

    // Autolink: copy `<...>` verbatim.
    if (ch === "<") {
      const end = autolinkEnd(index);
      if (end !== -1) {
        out += content.slice(index, end);
        index = end;
        continue;
      }
      out += ch;
      index++;
      continue;
    }

    // Backslash escape: never a delimiter, copy both chars.
    if (ch === "\\" && index + 1 < length) {
      out += content.slice(index, index + 2);
      index += 2;
      continue;
    }

    if (ch !== "$") {
      out += ch;
      index++;
      continue;
    }

    // Dollar run.
    let run = 0;
    while (content[index + run] === "$") run++;

    if (run >= 3) {
      out += content.slice(index, index + run);
      index += run;
      continue;
    }

    if (run === 2) {
      const close = findDisplayClose(index + 2);
      if (close === -1) {
        out += "\\$\\$";
        changed = true;
        index += 2;
        continue;
      }
      const inner = content.slice(index + 2, close);
      if (inner.trim().length === 0) {
        out += "\\$\\$";
        changed = true;
        index += 2;
        continue;
      }
      out += content.slice(index, close + 2);
      index = close + 2;
      continue;
    }

    // Single $: a digit means currency, whitespace (or end of input)
    // means it cannot open math — escape it.
    const next = content[index + 1];
    if (next === undefined || isMathSpace(next) || isMathDigit(next)) {
      out += "\\$";
      changed = true;
      index++;
      continue;
    }
    const close = findInlineClose(index + 1);
    if (close === -1) {
      out += "\\$";
      changed = true;
      index++;
      continue;
    }
    out += content.slice(index, close + 1);
    index = close + 1;
  }

  return changed ? out : content;
}
