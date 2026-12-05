"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import ReactMarkdown, { type Components } from "react-markdown";

import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
  sanitizeMathDelimiters,
} from "@/lib/markdown/math";
import { rehypeFindHighlight } from "@/lib/markdown/find-highlight";

// KaTeX styles load lazily: this chunk (CSS + its font references)
// is fetched only when a rendered reply actually contains `.katex`
// output. ssr: false — the component renders nothing on the server;
// the effect below detects math in the rendered DOM and loads the
// chunk then. Non-math replies never fetch KaTeX assets at all, and
// math replies look identical once the chunk loads (it is local, so
// the unstyled window is one paint plus a fast local fetch).
const KatexStyles = dynamic(() => import("./KatexStyles"), {
  ssr: false,
});

// Split out of ChatMessageBubble (perf): react-markdown + remark-gfm
// (+ micromark) is ~76 KB gzip. The bubble loads this with
// next/dynamic WITHOUT ssr: false, so the server still renders the
// markdown into the first HTML (no pop-in, no layout shift); only
// the library's JS moves to a separate chunk that loads after
// hydration. The Components overrides stay in the bubble (they need
// its CopyButton) and arrive as a prop — they are plain functions,
// not the heavy library.
//
// Math: remark-math + rehype-katex (see lib/markdown/math.ts) render
// $...$ / $$...$$ via KaTeX. $ inside code fences and inline code
// stays literal, and a malformed expression renders as an error,
// never a crash. The Thinking block shares this component, so it
// gets math rendering too. Detection is DOM-based on purpose: the
// rendered output is the ground truth (a regex over the raw markdown
// would re-implement remark-math and misfire on $ in code fences).
// Before rendering, the content passes through
// sanitizeMathDelimiters (same file): remark-math pairs $ purely by
// position, so one stray $ (a currency sign, a leading $) would
// shift every later pairing and swallow prose into math mode —
// KaTeX drops its whitespace ("Lettheballcostx"). The sanitizer
// escapes exactly the $ that cannot open or close a well-formed
// span, so only valid pairs reach remark-math and stray $ render
// as literal text. Code, link destinations and autolinks pass
// through it untouched.
export default function MarkdownContent({
  content,
  components,
  // In-chat find (P2-9): the current find query. When set, every
  // match inside the rendered Markdown is wrapped in <mark> by the
  // rehypeFindHighlight plugin (code and math excluded) — the same
  // gold treatment user text already had.
  findQuery,
}: {
  content: string;
  components: Components;
  findQuery?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hasMath, setHasMath] = useState(false);

  // Stray-$ sanitizing (see above) is a pure function of the raw
  // content, so memoise it with the content — the plugin list below
  // is memoised separately on the find query.
  const safeContent = useMemo(
    () => sanitizeMathDelimiters(content),
    [content]
  );

  // The highlight plugin is a new attacher identity per query, so
  // memoise the plugin list on the query — otherwise every render
  // would re-run the whole markdown pipeline.
  const rehypePlugins = useMemo(() => {
    const query = findQuery?.trim();
    return query
      ? [...(markdownRehypePlugins ?? []), rehypeFindHighlight(query)]
      : markdownRehypePlugins;
  }, [findQuery]);

  useEffect(() => {
    if (hasMath) return;
    if (containerRef.current?.querySelector(".katex")) {
      setHasMath(true);
    }
  }, [content, hasMath]);

  return (
    <div
      ref={containerRef}
      className="
        markdown-content min-w-0
        [&>*:first-child]:mt-0
        [&>*:last-child]:mb-0
        [&_h1]:mb-3 [&_h1]:mt-5
        [&_h1]:text-xl [&_h1]:font-bold
        [&_h1]:leading-tight [&_h1]:text-white
        [&_h2]:mb-3 [&_h2]:mt-5
        [&_h2]:text-lg [&_h2]:font-bold
        [&_h2]:leading-tight [&_h2]:text-white
        [&_h3]:mb-2 [&_h3]:mt-4
        [&_h3]:text-base [&_h3]:font-semibold
        [&_h3]:text-white
        [&_p]:my-3
        [&_strong]:font-semibold [&_strong]:text-white
        [&_em]:italic
        [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6
        [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6
        [&_li]:my-1 [&_li]:pl-1
        [&_li::marker]:text-[#D4AF37]
        [&_blockquote]:my-3
        [&_blockquote]:border-l-2
        [&_blockquote]:border-[#D4AF37]/50
        [&_blockquote]:pl-4
        [&_blockquote]:text-zinc-400
        [&_hr]:my-5 [&_hr]:border-white/10
        [&_input[type=checkbox]]:mr-2
        [&_input[type=checkbox]]:accent-[#D4AF37]
      "
    >
      {hasMath ? <KatexStyles /> : null}
      <ReactMarkdown
        remarkPlugins={markdownRemarkPlugins}
        rehypePlugins={rehypePlugins}
        skipHtml
        components={components}
      >
        {safeContent}
      </ReactMarkdown>
    </div>
  );
}
