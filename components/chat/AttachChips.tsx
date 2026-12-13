"use client";

import { X } from "lucide-react";
import type { ChatAttachmentInput } from "@/lib/chat-attachments";
import { Button } from "@/components/ui/button";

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
                border-line bg-fill
                py-1 pl-2 pr-1
                text-xs font-medium text-zinc-300
              "
            >
              <span className="truncate">{attachment.name}</span>
              <Button variant="ghost" size="icon-xs"
                type="button"
                onClick={() => onRemove(attachment.name)}
                aria-label={`Remove ${attachment.name}`}
                className="shrink-0 text-zinc-400 hover:bg-fill-strong hover:text-zinc-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </span>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="mb-2 px-1 text-xs text-red-400">
          {error}
        </p>
      )}
    </>
  );
}
