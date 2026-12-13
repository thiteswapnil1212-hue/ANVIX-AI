"use client";

import { BookmarkPlus, GitFork, Pencil, Pin, RotateCcw, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import CopyButton from "./CopyButton";
import ListenButton from "./ListenButton";

/**
 * Message action row (P3 rebuild) — Branch / Listen / Compare /
 * Copy, plus Edit (user, Wave 1), Regenerate (assistant, Wave 1)
 * and Pin (both roles, Wave 1 feature 3).
 *
 * UX item 12: smaller and subtler. Compact ghost buttons (no
 * boxed chips crowding the bubble); on hover-capable devices the
 * row fades in when the message is hovered or focus is inside
 * it (keyboard users always reveal it via focus-within); on
 * touch (no hover) it stays visible but compact. The row is
 * always in-flow at full height — only opacity changes — so
 * the 2026-11-29 collapse trap (buttons landing outside the
 * article, unclickable) cannot recur, and layout never shifts.
 * The bubble article carries `group/message` for the hover.
 * Copy/Listen take the same compact ghost style via their
 * `compact` prop, so the whole row is one height.
 */

const ACTION_BUTTON_CLASS =
  "gap-1 rounded-lg px-2 text-micro text-zinc-400 hover:bg-gold/10 hover:text-gold-hover";

interface MessageActionsProps {
  isAssistant: boolean;
  content: string;
  onFork?: () => void;
  comparePrompt?: string;
  compareOpen: boolean;
  onToggleCompare: () => void;
  /** Edit this user message inline (Wave 1 feature 1; user only). */
  onEdit?: () => void;
  /** Regenerate this assistant answer (Wave 1 feature 1; assistant
   *  only). The current answer is kept as a variant. */
  onRegenerate?: () => void;
  /** True once this conversation hit the regenerate cap (5/session). */
  regenerateDisabled?: boolean;
  /** True when this message is pinned (Wave 1 feature 3). */
  pinned?: boolean;
  /** Toggle the pin on this message (Wave 1 feature 3; both roles).
   *  Distinct from conversation pin ("Pin chat" in the sidebar). */
  onTogglePin?: () => void;
  /**
   * Save this user message as a reusable template (Wave 2; user
   * only). Omit to hide the button.
   */
  onSaveTemplate?: () => void;
  /** True once this message has been saved as a template. */
  templateSaved?: boolean;
}

export default function MessageActions({
  isAssistant,
  content,
  onFork,
  comparePrompt,
  compareOpen,
  onToggleCompare,
  onEdit,
  onRegenerate,
  regenerateDisabled,
  pinned,
  onTogglePin,
  onSaveTemplate,
  templateSaved = false,
}: MessageActionsProps) {
  return (
    <div
      className={`
        mt-1.5 flex flex-wrap items-center gap-0.5
        transition-opacity duration-150
        [@media(hover:hover)]:opacity-0
        [@media(hover:hover)]:group-hover/message:opacity-100
        focus-within:opacity-100
        ${isAssistant ? "justify-end" : "justify-start"}
      `}
    >
      {onFork && (
        <Button variant="ghost" size="sm"
          type="button"
          onClick={onFork}
          aria-label="Branch chat from this message"
          title="Branch chat from here — copies this chat up to this message into a new chat"
          className={ACTION_BUTTON_CLASS}
        >
          <GitFork className="h-4 w-4" aria-hidden="true" />
          <span>Branch</span>
        </Button>
      )}
      {!isAssistant && onEdit ? (
        <Button variant="ghost" size="sm"
          type="button"
          onClick={onEdit}
          aria-label="Edit message"
          title="Edit and resend this message"
          className={ACTION_BUTTON_CLASS}
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
          <span>Edit</span>
        </Button>
      ) : null}
      {isAssistant && onRegenerate ? (
        <Button variant="ghost" size="sm"
          type="button"
          onClick={onRegenerate}
          disabled={regenerateDisabled}
          aria-label="Regenerate answer"
          title={
            regenerateDisabled
              ? "Regenerate limit reached for this chat (5 per session)"
              : "Generate a new answer — the current answer is kept as a variant"
          }
          className={ACTION_BUTTON_CLASS}
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>Regenerate</span>
        </Button>
      ) : null}
      {onTogglePin ? (
        <Button variant="ghost" size="sm"
          type="button"
          onClick={onTogglePin}
          aria-pressed={pinned === true}
          aria-label={pinned ? "Unpin message" : "Pin message"}
          title={
            pinned
              ? "Unpin this message"
              : "Pin this message — find it in the Pinned list at the top"
          }
          className={`
            ${ACTION_BUTTON_CLASS}
            ${
              pinned
                ? "text-gold-hover"
                : ""
            }
          `}
        >
          <Pin className="h-4 w-4" aria-hidden="true" />
          <span>{pinned ? "Pinned" : "Pin"}</span>
        </Button>
      ) : null}
      {!isAssistant && onSaveTemplate ? (
        <Button variant="ghost" size="sm"
          type="button"
          onClick={onSaveTemplate}
          disabled={templateSaved}
          aria-label={
            templateSaved
              ? "Saved as a template"
              : "Save this prompt as a template"
          }
          title={
            templateSaved
              ? "Saved — find it in the template picker under My templates"
              : "Save this prompt as a template — reuse it from the template picker"
          }
          className={`
            ${ACTION_BUTTON_CLASS}
            ${templateSaved ? "text-gold-hover" : ""}
          `}
        >
          <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
          <span>{templateSaved ? "Saved ✓" : "Save as template"}</span>
        </Button>
      ) : null}
      {isAssistant && content.trim() ? (
        <ListenButton text={content} compact />
      ) : null}
      {isAssistant && comparePrompt?.trim() ? (
        <Button variant="ghost" size="sm"
          type="button"
          onClick={onToggleCompare}
          aria-expanded={compareOpen}
          aria-label="Compare with a second model"
          title="Compare with a second model (your own OpenRouter key)"
          className={ACTION_BUTTON_CLASS}
        >
          <Scale className="h-4 w-4" aria-hidden="true" />
          <span>Compare</span>
        </Button>
      ) : null}
      <CopyButton text={content} label="Copy" compact />
    </div>
  );
}
