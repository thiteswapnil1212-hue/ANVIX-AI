"use client";

import { X } from "lucide-react";
import type { ChatAttachmentInput } from "@/lib/chat-attachments";

/**
 * Attachment chips + attach error (P2 split). Render-only extraction
 * from ChatInput; the file-prep handlers and state stay in the
 * parent. No behaviour changed.
 */

interface AttachChipsProps {
  attachments: ChatAttachmentInput[];
  error: string | null;
  onRemove: (name: string) => void;
}

export default function AttachChips({
  attachments,
  error,
  onRemove,
}: AttachChipsProps) {
  return (
    <>
      {attachments.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5 px-1 pt-1">
          {attachments.map((attachment) => (
            <span
              key={attachment.name}
              className="
                inline-flex max-w-full items-center
                gap-1.5 rounded-lg border
                border-white/10 bg-white/[0.05]
                py-1 pl-2 pr-1
                text-[11px] font-medium text-zinc-300
              "
            >
              <span className="truncate">{attachment.name}</span>
              <button
                type="button"
                onClick={() => onRemove(attachment.name)}
                aria-label={`Remove ${attachment.name}`}
                className="
                  flex h-4 w-4 shrink-0 items-center
                  justify-center rounded text-zinc-500
                  transition-colors hover:bg-white/10
                  hover:text-zinc-200
                  focus-visible:outline-none
                  focus-visible:ring-2
                  focus-visible:ring-[#D4AF37]/60
                "
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="mb-2 px-1 text-[11px] text-red-400">
          {error}
        </p>
      )}
    </>
  );
}
