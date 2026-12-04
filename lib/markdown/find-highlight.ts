import type { Element, ElementContent, Root, RootContent, Text } from "hast";

/**
 * In-chat find (P2-9): inline `<mark>` highlighting inside assistant
 * (Markdown) answers.
 *
 * User messages are plain text, so ChatMessageBubble splits them
 * directly; assistant text renders through react-markdown, where a
 * string split would break the markup. This rehype plugin runs on
 * the hast tree AFTER rehype-katex and wraps every case-insensitive
 * match of the query in a `<mark>` — same gold treatment as the
 * user-text path (`bg-[#D4AF37]/45`), keeping the gold ring on the
 * active match's message.
 *
 * Deliberately NOT highlighted:
 * - code (`code` / `pre` subtrees): code is literal — a match there
 *   is a source-text coincidence, and marking inside a code block
 *   reads as syntax, not a find hit. The find counts in
 *   `lib/chat/find-in-chat.ts` still count those occurrences, so a
 *   code-only match lands the row with the gold ring only.
 * - math (KaTeX output, `math` / `annotation` nodes and any element
 *   carrying a `katex` class): splitting a rendered formula's text
 *   nodes would corrupt the formula.
 * - `script` / `style`: never rendered text.
 *
 * The query is matched as plain text (lowercased substring), never
 * as markup or a regex, so it cannot inject elements. Empty query
 * returns a no-op plugin.
 */
export const FIND_MARK_CLASSNAME = ["rounded", "bg-[#D4AF37]/45", "text-inherit"];

const SKIP_TAGS = new Set([
  "code",
  "pre",
  "script",
  "style",
  "math",
  "annotation",
]);

function hasKatexClass(element: Element): boolean {
  // hast types className as string[] | undefined, but other hast
  // producers can hand over a plain string — read it as unknown so
  // both shapes are handled without fighting the type.
  const className: unknown = element.properties?.className;
  if (typeof className === "string") return className.includes("katex");
  if (Array.isArray(className)) {
    return className.some(
      (entry) => typeof entry === "string" && entry.includes("katex")
    );
  }
  return false;
}

function splitTextNode(node: Text, needle: string): ElementContent[] {
  const lower = node.value.toLowerCase();
  const parts: ElementContent[] = [];
  let from = 0;
  for (;;) {
    const at = lower.indexOf(needle, from);
    if (at === -1) break;
    if (at > from) {
      parts.push({ type: "text", value: node.value.slice(from, at) });
    }
    const mark: Element = {
      type: "element",
      tagName: "mark",
      properties: { className: [...FIND_MARK_CLASSNAME] },
      children: [
        {
          type: "text",
          value: node.value.slice(at, at + needle.length),
        },
      ],
    };
    parts.push(mark);
    from = at + needle.length;
  }
  if (from < node.value.length) {
    parts.push({ type: "text", value: node.value.slice(from) });
  }
  return parts;
}

function visitChildren(children: RootContent[], needle: string): void {
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.type === "text") {
      const split = splitTextNode(child, needle);
      // Replace the text node in place only when a match was found
      // (split returns the single original node otherwise — the
      // length-1, still-a-text check keeps the tree identical).
      if (split.length !== 1 || split[0].type !== "text") {
        children.splice(i, 1, ...split);
        i += split.length - 1;
      }
    } else if (child.type === "element") {
      if (SKIP_TAGS.has(child.tagName) || hasKatexClass(child)) continue;
      // Void elements (br, hr, img, GFM checkbox inputs) carry no
      // children — visiting undefined would throw.
      if (child.children) visitChildren(child.children, needle);
    }
  }
}

/** Rehype plugin: wrap find-query matches in `<mark>`. A unified
 *  plugin is an attacher returning the transformer — returning the
 *  transformer directly would make unified call it with no tree. */
export function rehypeFindHighlight(query: string) {
  const needle = query.trim().toLowerCase();
  return () => (tree: Root): void => {
    if (!needle) return;
    visitChildren(tree.children, needle);
  };
}
