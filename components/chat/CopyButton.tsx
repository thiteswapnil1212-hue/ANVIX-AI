"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

/**
 * Copy button with copied/failed feedback (P3 split). Used by the
 * message action row ("Copy message") and by code blocks
 * ("Copy code"). Render-only extraction from ChatMessageBubble;
 * no behaviour changed. Base hit area is 44px (the code header
 * passes a smaller class, which Tailwind resolves to the same
 * 44px — consistent everywhere).
 */
export default function CopyButton({
  text,
  label = "Copy",
  className = "",
}: {
  text: string;
  label?: string;
  className?: string;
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
    <button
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
      className={`
        tap-target
        inline-flex min-h-11 items-center justify-center gap-1.5
        rounded-lg border border-line bg-fill
        px-2.5 text-xs font-medium text-zinc-400
        transition-colors hover:border-gold/20
        hover:bg-gold/10 hover:text-gold-hover
        focus-visible:outline-none focus-visible:ring-2
        focus-visible:ring-gold/70
        ${className}
      `}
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
    </button>
  );
}
