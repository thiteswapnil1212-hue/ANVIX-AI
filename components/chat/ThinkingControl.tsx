"use client";

import { Brain } from "lucide-react";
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

const THINKING_HINTS: Record<ThinkingChoice, string> = {
  off: "Fastest, lowest quota use.",
  fast: "A little reasoning.",
  deep: "Hardest reasoning, most quota.",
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
    <button
      type="button"
      disabled={disabled}
      onClick={() => onThinkingSelect(next)}
      title={`Thinking: ${THINKING_LABELS[thinking]} — ${THINKING_HINTS[thinking]} Tap for ${THINKING_LABELS[next]} thinking.`}
      aria-label={`Thinking effort: ${THINKING_LABELS[thinking]}. Tap for ${THINKING_LABELS[next]} thinking.`}
      className={`
        flex shrink-0 items-center gap-1.5
        rounded-full border px-3 py-1.5
        text-xs font-medium transition-colors
        focus-visible:outline-none
        focus-visible:ring-2
        focus-visible:ring-[#D4AF37]/60
        disabled:cursor-not-allowed disabled:opacity-50
        ${
          thinking === "off"
            ? "border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
            : "border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E9C96B]"
        }
      `}
    >
      <Brain className="h-3.5 w-3.5" aria-hidden="true" />
      Thinking: {THINKING_LABELS[thinking]}
    </button>
  );
}
