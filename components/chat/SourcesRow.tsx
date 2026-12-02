"use client";

import { ExternalLink, Globe } from "lucide-react";
import type { GroundingSource } from "@/lib/gemini/grounding";

/**
 * Grounded sources as a horizontal chip row (P3 rebuild). The old
 * stacked list pushed the message taller on every grounded reply;
 * chips scroll sideways instead. The "Grounded" badge still appears
 * ONLY when sources actually arrived with the answer: grounding
 * degrades silently on quota, so this badge never appears for an
 * ungrounded reply — and no fake badge is ever shown.
 */
export default function SourcesRow({
  sources,
}: {
  sources: GroundingSource[];
}) {
  // Web sources carry http(s) uris; RAG document sources carry
  // `rag:<documentId>` uris (Wave 2) — those render as plain chips,
  // never as links, and the badge reads "Your documents" when there
  // is no web source at all.
  const hasWebSource = sources.some((source) =>
    source.uri.startsWith("http")
  );
  const chipClass =
    "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400";
  return (
    <div className="mt-4 border-t border-white/[0.06] pt-3">
      <div className="mb-2 flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-300">
          <Globe className="h-3 w-3" aria-hidden="true" />
          {hasWebSource ? "Grounded" : "Your documents"}
        </span>
        <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-zinc-500">
          Sources
        </p>
      </div>
      <div className="scrollbar-hidden flex gap-1.5 overflow-x-auto">
        {sources.map((source, index) => {
          const inner = (
            <>
              <span className="shrink-0 font-medium tabular-nums text-zinc-500">
                {index + 1}.
              </span>
              <span className="max-w-[180px] truncate">
                {source.title}
              </span>
              {source.uri.startsWith("http") ? (
                <ExternalLink
                  className="h-3 w-3 shrink-0 text-zinc-500"
                  aria-hidden="true"
                />
              ) : null}
            </>
          );
          return source.uri.startsWith("http") ? (
            <a
              key={`${source.uri}-${index}`}
              href={source.uri}
              target="_blank"
              rel="noopener noreferrer"
              title={source.title}
              className={`${chipClass} transition-colors hover:border-[#D4AF37]/30 hover:bg-[#D4AF37]/[0.08] hover:text-[#E9C96B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60`}
            >
              {inner}
            </a>
          ) : (
            <span
              key={`${source.uri}-${index}`}
              title={source.title}
              className={chipClass}
            >
              {inner}
            </span>
          );
        })}
      </div>
    </div>
  );
}
