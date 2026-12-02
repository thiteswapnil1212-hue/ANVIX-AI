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
      <button
        type="button"
        onClick={() => setMenuOpen((open) => !open)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label="Export this chat"
        title="Download this chat as a file"
        className="
          inline-flex min-h-11 items-center gap-1.5 rounded-lg
          px-2.5 text-xs font-medium text-zinc-400
          transition-colors hover:bg-white/[0.06] hover:text-zinc-100
          disabled:opacity-40
          focus-visible:outline-none focus-visible:ring-2
          focus-visible:ring-[#D4AF37]/60
        "
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">Export</span>
      </button>

      {menuOpen && !disabled ? (
        <div
          role="menu"
          aria-label="Export format"
          className="
            absolute right-0 top-12 z-30 w-64 rounded-xl border
            border-white/10 bg-[#18181B] p-1.5 shadow-2xl
          "
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => download("md")}
            className="
              flex min-h-11 w-full items-center gap-2.5 rounded-lg
              px-3 text-left text-[13px] text-zinc-200
              transition-colors hover:bg-white/[0.06]
              focus-visible:outline-none focus-visible:ring-2
              focus-visible:ring-[#D4AF37]/60
            "
          >
            <FileText className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
            <span>
              Markdown (.md)
              <span className="block text-[11px] text-zinc-500">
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
              px-3 text-left text-[13px] text-zinc-200
              transition-colors hover:bg-white/[0.06]
              focus-visible:outline-none focus-visible:ring-2
              focus-visible:ring-[#D4AF37]/60
            "
          >
            <FileText className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
            <span>
              Plain text (.txt)
              <span className="block text-[11px] text-zinc-500">
                Simple lines, no formatting
              </span>
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
