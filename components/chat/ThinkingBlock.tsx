"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import dynamic from "next/dynamic";
import { ChevronDown, Sparkles } from "lucide-react";

// Lazy (perf): the markdown renderer is loaded without ssr: false,
// so the server still renders the content into the first HTML and
// only the library's JS moves to a separate chunk. The skeleton
// covers the rare case the chunk arrives late on the client.
const MarkdownContent = dynamic(() => import("./MarkdownContent"), {
  loading: () => (
    <div className="animate-pulse" aria-hidden="true">
      <div className="mb-3 h-4 w-3/4 rounded bg-fill" />
      <div className="mb-3 h-4 w-full rounded bg-fill" />
      <div className="h-4 w-2/3 rounded bg-fill" />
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
    <div className="mb-3 overflow-hidden rounded-xl border border-line-soft bg-fill-soft">
      <Button variant="ghost"
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="tap-target h-auto w-full justify-start gap-2 rounded-none px-3 py-2 text-left text-xs text-zinc-400 hover:bg-transparent hover:text-zinc-200"
      >
        <ChevronDown
          className={`
            h-4 w-4 shrink-0 text-zinc-400
            transition-transform duration-150
            ${open ? "" : "-rotate-90"}
          `}
          aria-hidden="true"
        />
        <Sparkles
          className="h-4 w-4 shrink-0 text-gold"
          aria-hidden="true"
        />
        Thinking
      </Button>

      {open && (
        <div className="border-t border-line-soft px-3 py-2.5 text-sm leading-6 text-zinc-400">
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
