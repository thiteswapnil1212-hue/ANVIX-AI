"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Check, Copy } from "lucide-react";

/**
 * Copy button with copied/failed feedback (P3 split). Used by the
 * message action row ("Copy") and by code blocks ("Copy code").
 * Render-only extraction from ChatMessageBubble; no behaviour
 * changed. Default hit area is 44px (code header); the message
 * action row passes `compact` for the UX item 12 ghost/sm style
 * matching its sibling actions.
 */
export default function CopyButton({
  text,
  label = "Copy",
  className = "",
  compact = false,
}: {
  text: string;
  label?: string;
  className?: string;
  compact?: boolean;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">(
    "idle"
  );
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimeoutRef = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  useEffect(() => clearTimeoutRef, [clearTimeoutRef]);

  const handleCopy = useCallback(async () => {
    clearTimeoutRef();
    setStatus("idle");

    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }

      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("error");
    }

    timeoutRef.current = setTimeout(() => {
      setStatus("idle");
      timeoutRef.current = null;
    }, 1800);
  }, [text, clearTimeoutRef]);

  return (
    <Button
      variant={compact ? "ghost" : "outline"}
      size={compact ? "sm" : "lg"}
      type="button"
      onClick={handleCopy}
      aria-label={
        status === "copied"
          ? `${label} copied`
          : status === "error"
            ? `${label} failed`
            : label
      }
      title={
        status === "copied"
          ? "Copied!"
          : status === "error"
            ? "Copy failed"
            : label
      }
      className={
        compact
          ? `gap-1 rounded-lg px-2 text-micro text-zinc-400 hover:bg-gold/10 hover:text-gold-hover ${className}`
          : `tap-target gap-1.5 rounded-lg border-line bg-fill px-2.5 text-micro text-zinc-400 hover:border-gold/20 hover:bg-gold/10 hover:text-gold-hover ${className}`
      }
    >
      {status === "copied" ? (
        <Check className="h-4 w-4 text-emerald-400" />
      ) : (
        <Copy
          className={`h-4 w-4 ${
            status === "error" ? "text-red-400" : ""
          }`}
        />
      )}
      <span>
        {status === "copied"
          ? "Copied"
          : status === "error"
            ? "Failed"
            : label}
      </span>
    </Button>
  );
}
