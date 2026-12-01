"use client";

import { GitFork, Scale } from "lucide-react";
import CopyButton from "./CopyButton";
import ListenButton from "./ListenButton";

/**
 * Message action row (P3 rebuild) — Branch / Listen / Compare /
 * Copy. ALWAYS visible but quiet (zinc-500, gold on hover/focus),
 * 44px hit area, keyboard-focusable. Replaces the hover-reveal
 * row that hid every action on desktop until hover — and the
 * collapse wrapper that once made the buttons unclickable (the
 * 2026-11-29 collapse trap). No hover is needed to discover the
 * actions anymore.
 */

const ACTION_BUTTON_CLASS = `
  tap-target
  inline-flex min-h-11 items-center justify-center gap-1.5
  rounded-lg border border-white/10 bg-white/[0.04]
  px-2.5 text-xs font-medium text-zinc-500
  transition-colors hover:border-[#D4AF37]/30
  hover:bg-[#D4AF37]/[0.08] hover:text-[#E9C96B]
  focus-visible:outline-none focus-visible:ring-2
  focus-visible:ring-[#D4AF37]/60
`;

interface MessageActionsProps {
  isAssistant: boolean;
  content: string;
  onFork?: () => void;
  comparePrompt?: string;
  compareOpen: boolean;
  onToggleCompare: () => void;
}

export default function MessageActions({
  isAssistant,
  content,
  onFork,
  comparePrompt,
  compareOpen,
  onToggleCompare,
}: MessageActionsProps) {
  return (
    <div
      className={`
        mt-3 flex gap-2
        ${isAssistant ? "justify-end" : "justify-start"}
      `}
    >
      {onFork && (
        <button
          type="button"
          onClick={onFork}
          aria-label="Branch chat from this message"
          title="Branch chat from here — copies this chat up to this message into a new chat"
          className={ACTION_BUTTON_CLASS}
        >
          <GitFork className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Branch</span>
        </button>
      )}
      {isAssistant && content.trim() ? (
        <ListenButton text={content} />
      ) : null}
      {isAssistant && comparePrompt?.trim() ? (
        <button
          type="button"
          onClick={onToggleCompare}
          aria-expanded={compareOpen}
          aria-label="Compare with a second model"
          title="Compare with a second model (your own OpenRouter key)"
          className={ACTION_BUTTON_CLASS}
        >
          <Scale className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Compare</span>
        </button>
      ) : null}
      <CopyButton text={content} label="Copy message" />
    </div>
  );
}
