"use client";

import { Brain } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ThinkingChoice } from "@/lib/chat-modes";

/**
 * Thinking as a one-tap cycle button (P2 rebuild) — always visible
 * in the composer's control row. Off → Fast → Deep → Off. The label
 * always shows the current level, so the state is visible without
 * opening anything. Replaces the thinking section that used to live
 * 2 taps deep inside the mode dropdown.
 *
 * Naming (audit A5 item 33): "Fast" is both a chat MODE and a
 * thinking level, so a bare "switch to Fast" read as a mode switch
 * — with Fast mode already on, "Thinking effort: Off. Activate to
 * switch to Fast." sounded broken. Every label here qualifies the
 * level as *thinking* ("Thinking: Off", "Tap for Fast thinking"),
 * so it can never be read as the mode.
 */

const THINKING_ORDER: ThinkingChoice[] = ["off", "fast", "deep"];

// UX item 10: Off/Fast/Deep were unexplained. Short honest
// descriptions, shown in the title and read in the aria-label
// (the control is a one-tap cycle, so there is no menu to put
// them under): Off = fastest, no extra reasoning step; Fast =
// a quick reasoning pass; Deep = longer, more careful reasoning.
const THINKING_HINTS: Record<ThinkingChoice, string> = {
  off: "fastest — no extra reasoning step",
  fast: "a quick reasoning pass",
  deep: "longer, more careful reasoning",
};

const THINKING_LABELS: Record<ThinkingChoice, string> = {
  off: "Off",
  fast: "Fast",
  deep: "Deep",
};

interface ThinkingControlProps {
  thinking: ThinkingChoice;
  onThinkingSelect: (choice: ThinkingChoice) => void;
  disabled: boolean;
}

export default function ThinkingControl({
  thinking,
  onThinkingSelect,
  disabled,
}: ThinkingControlProps) {
  const next =
    THINKING_ORDER[
      (THINKING_ORDER.indexOf(thinking) + 1) % THINKING_ORDER.length
    ];

  return (
    <span className="group/thinking relative inline-flex shrink-0">
    <Button variant="ghost" size="sm"
      type="button"
      disabled={disabled}
      onClick={() => onThinkingSelect(next)}
      title={`Thinking: ${THINKING_LABELS[thinking]} — ${THINKING_HINTS[thinking]}. Tap for ${THINKING_LABELS[next]} thinking (${THINKING_HINTS[next]}).`}
      aria-label={`Thinking effort: ${THINKING_LABELS[thinking]} — ${THINKING_HINTS[thinking]}. Tap for ${THINKING_LABELS[next]} thinking.`}
      className={`shrink-0 gap-1.5 rounded-full border px-3 text-micro ${
          thinking === "off"
            ? "border-line-soft bg-fill-soft text-zinc-400 hover:bg-fill hover:text-zinc-200"
            : "border-gold/40 bg-gold/10 text-gold-hover hover:bg-gold/10 hover:text-gold-hover"
        }`}
    >
      <Brain className="h-4 w-4" aria-hidden="true" />
      Thinking: {THINKING_LABELS[thinking]}
    </Button>
    <span
      aria-hidden="true"
      className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-52 -translate-x-1/2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-micro text-zinc-300 opacity-0 shadow-lg transition-opacity group-hover/thinking:opacity-100 group-focus-within/thinking:opacity-100"
    >
      Thinking: {THINKING_LABELS[thinking]} — {THINKING_HINTS[thinking]}.
      Tap for {THINKING_LABELS[next]} thinking ({THINKING_HINTS[next]}).
    </span>
    </span>
  );
}
