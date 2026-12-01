"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, Sparkles } from "lucide-react";

// Lazy (perf): the markdown renderer is loaded without ssr: false,
// so the server still renders the content into the first HTML and
// only the library's JS moves to a separate chunk. The skeleton
// covers the rare case the chunk arrives late on the client.
const MarkdownContent = dynamic(() => import("./MarkdownContent"), {
  loading: () => (
    <div className="animate-pulse" aria-hidden="true">
      <div className="mb-3 h-4 w-3/4 rounded bg-white/[0.06]" />
      <div className="mb-3 h-4 w-full rounded bg-white/[0.06]" />
      <div className="h-4 w-2/3 rounded bg-white/[0.06]" />
    </div>
  ),
});

/**
 * Collapsible thought-summary block (P3 split) — default closed.
 * Render-only extraction from ChatMessageBubble; no behaviour
 * changed.
 */
export default function ThinkingBlock({ thinking }: { thinking: string }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.02]">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="
          tap-target
          flex w-full items-center gap-2 px-3 py-2
          text-left text-xs font-medium text-zinc-400
          transition-colors hover:text-zinc-200
          focus-visible:outline-none
          focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60
        "
      >
        <ChevronDown
          className={`
            h-3.5 w-3.5 shrink-0 text-zinc-500
            transition-transform duration-150
            ${open ? "" : "-rotate-90"}
          `}
          aria-hidden="true"
        />
        <Sparkles
          className="h-3.5 w-3.5 shrink-0 text-[#D4AF37]"
          aria-hidden="true"
        />
        Thinking
      </button>

      {open && (
        <div className="border-t border-white/[0.06] px-3 py-2.5 text-[13px] leading-6 text-zinc-400">
          {/* The reasoning arrives as markdown ("**Considering the
              Details**" etc.) — render it with the same markdown
              renderer as the answer, not as raw text. No component
              overrides: thinking text is short prose, not code. */}
          <MarkdownContent content={thinking} components={{}} />
        </div>
      )}
    </div>
  );
}
