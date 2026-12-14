"use client";

import { Check, Loader2, Wrench, X } from "lucide-react";
import type { ToolStepState } from "@/lib/chat/chat-state";

/**
 * Connected-tool (MCP) step rows on an assistant answer — one row
 * per tool call that actually ran in Deep mode, running → done /
 * error. These rows ARE the disclosure that tools were used: when
 * no tool ran, nothing renders (no "used tools" badge, ever).
 * Session-local display data, same rule as the Thinking block.
 */
export default function ToolStepRows({
  steps,
}: {
  steps: ToolStepState[];
}) {
  if (steps.length === 0) return null;
  return (
    <div
      className="mb-3 overflow-hidden rounded-xl border border-line-soft bg-fill-soft"
      aria-label="Connected tool steps"
    >
      {steps.map((step) => (
        <div
          key={step.id}
          className="flex items-center gap-2 border-b border-line-soft px-3 py-2 text-small text-zinc-300 last:border-b-0"
        >
          <Wrench className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
          <span className="min-w-0 flex-1">{step.label}</span>
          {step.state === "running" ? (
            <Loader2
              className="h-4 w-4 shrink-0 animate-spin text-zinc-400"
              aria-label="Running"
            />
          ) : step.state === "done" ? (
            <Check
              className="h-4 w-4 shrink-0 text-gold"
              aria-label="Done"
            />
          ) : (
            <span className="flex shrink-0 items-center gap-1 text-micro text-zinc-400">
              <X className="h-4 w-4" aria-hidden="true" />
              Couldn&apos;t reach it
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
