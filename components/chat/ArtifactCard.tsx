"use client";

import { PanelTop } from "lucide-react";
import type { ChatArtifact } from "@/lib/artifacts";

/**
 * Artifact card inside a message (P3 split) — opens the artifact
 * in the side panel. Render-only extraction from ChatMessageBubble;
 * no behaviour changed.
 */
export default function ArtifactCard({
  artifact,
  onOpen,
}: {
  artifact: ChatArtifact;
  onOpen: (artifact: ChatArtifact) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(artifact)}
      className="
        mt-4 flex w-full items-center gap-3
        rounded-xl border border-gold/30
        bg-gold/[0.06] px-3 py-2.5 text-left
        transition-colors hover:border-gold/50
        hover:bg-gold/[0.10]
        focus-visible:outline-none
        focus-visible:ring-2 focus-visible:ring-gold/60
      "
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold/25 bg-gold/10">
        <PanelTop
          className="h-4 w-4 text-gold"
          aria-hidden="true"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-zinc-100">
          {artifact.title}
        </span>
        <span className="mt-0.5 block text-[11px] leading-4 text-zinc-400">
          {artifact.partial
            ? "Interrupted — partial preview · HTML · sandboxed, no network — tap to open"
            : "Interactive artifact · HTML · sandboxed, no network — tap to open"}
        </span>
      </span>
      <span className="shrink-0 rounded-md bg-gold px-2 py-1 text-[11px] font-semibold text-black">
        Open
      </span>
    </button>
  );
}
