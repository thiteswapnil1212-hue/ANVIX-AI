"use client";

import {
  CHAT_MODES,
  type ChatMode,
  type ChatModeId,
} from "@/lib/chat-modes";
import { Button } from "@/components/ui/button";

/**
 * Mode as a segmented control (P2 rebuild) — always visible in the
 * composer's control row, one tap to switch. Replaces the mode
 * dropdown that used to hide while the user typed. F-P2-4: picking
 * a mode never touches the thinking level — mode and thinking are
 * independent controls, and thinking changes only via the Thinking
 * control.
 */

interface ModeControlProps {
  selectedMode: ChatModeId;
  onModeSelect: (mode: ChatMode) => void;
  disabled: boolean;
}

export default function ModeControl({
  selectedMode,
  onModeSelect,
  disabled,
}: ModeControlProps) {
  const selectedModeInfo = CHAT_MODES.find((m) => m.id === selectedMode);
  return (
    <span className="group/mode relative inline-flex shrink-0">
    <div
      className="flex shrink-0 items-center gap-0.5 rounded-full border border-line-soft bg-fill-soft p-0.5"
      role="group"
      aria-label="Chat mode"
    >
      {CHAT_MODES.map((mode) => {
        const selected = selectedMode === mode.id;

        return (
          <Button variant="ghost" size="sm"
            key={mode.id}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onModeSelect(mode)}
            title={`${mode.name} — ${mode.blurb}`}
            className={`rounded-full px-3 text-micro ${
                selected
                  ? "bg-gold text-black hover:bg-gold-hover hover:text-black"
                  : "text-zinc-400 hover:bg-fill hover:text-zinc-200"
              }`}
          >
            {mode.name}
          </Button>
        );
      })}
    </div>
    {selectedModeInfo && (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-52 -translate-x-1/2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-micro text-zinc-300 opacity-0 shadow-lg transition-opacity group-hover/mode:opacity-100 group-focus-within/mode:opacity-100"
      >
        {selectedModeInfo.name} — {selectedModeInfo.blurb}
      </span>
    )}
    </span>
  );
}
