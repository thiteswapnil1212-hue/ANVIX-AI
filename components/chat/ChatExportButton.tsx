"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileText } from "lucide-react";
import {
  chatExportFilename,
  conversationToMarkdown,
  conversationToText,
  downloadTextFile,
} from "@/lib/chat/chat-export";
import type { ChatConversation } from "@/lib/chat/chat-state";
import { Button } from "@/components/ui/button";
import { handleMenuKeyDown } from "@/hooks/useMenuKeyboard";

/**
 * Single-chat export button (Wave 1 feature 2) — sits in the chat
 * toolbar next to Share. A small menu offers Markdown (.md) and
 * Text (.txt); the download is client-only, built from the loaded
 * conversation. Disabled on an empty chat.
 */

interface ChatExportButtonProps {
  conversation: ChatConversation | null;
}

export default function ChatExportButton({
  conversation,
}: ChatExportButtonProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const disabled =
    !conversation || conversation.messages.length === 0;

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const download = (ext: "md" | "txt") => {
    if (!conversation) return;
    setMenuOpen(false);
    if (ext === "md") {
      downloadTextFile(
        chatExportFilename(conversation.title, "md"),
        conversationToMarkdown(conversation),
        "text/markdown"
      );
    } else {
      downloadTextFile(
        chatExportFilename(conversation.title, "txt"),
        conversationToText(conversation),
        "text/plain"
      );
    }
  };

  return (
    <div ref={menuRef} className="relative">
      <Button variant="ghost" size="lg"
        type="button"
        onClick={() => setMenuOpen((open) => !open)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label="Export this chat"
        title="Download this chat as a file"
        className="text-xs text-zinc-400 hover:bg-fill hover:text-zinc-100"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">Export</span>
      </Button>

      {menuOpen && !disabled ? (
        <div
          role="menu"
          onKeyDown={handleMenuKeyDown}
          aria-label="Export format"
          className="
            absolute right-0 top-12 z-30 w-64 rounded-xl border
            border-line bg-surface-3 p-1.5 shadow-popover
          "
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => download("md")}
            className="
              flex min-h-11 w-full items-center gap-2.5 rounded-lg
              px-3 text-left text-sm text-zinc-200
              transition-colors hover:bg-fill
              focus-visible:outline-none focus-visible:ring-2
              focus-visible:ring-gold/70
            "
          >
            <FileText className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
            <span>
              Markdown (.md)
              <span className="block text-xs text-zinc-400">
                Headings, timestamps, pinned marks
              </span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => download("txt")}
            className="
              flex min-h-11 w-full items-center gap-2.5 rounded-lg
              px-3 text-left text-sm text-zinc-200
              transition-colors hover:bg-fill
              focus-visible:outline-none focus-visible:ring-2
              focus-visible:ring-gold/70
            "
          >
            <FileText className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
            <span>
              Plain text (.txt)
              <span className="block text-xs text-zinc-400">
                Simple lines, no formatting
              </span>
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
