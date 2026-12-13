"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Volume2, Square } from "lucide-react";
import {
  startReadAloud,
  type ReadAloudHandle,
} from "@/lib/tts-client";
import { Button } from "@/components/ui/button";

/**
 * "Listen" on an assistant reply.
 *
 * Tries Gemini TTS first (free through 31 Dec 2026, 5/day); when
 * Gemini voice is unavailable, expired, or the cap is hit, it falls
 * back to the browser's built-in voice automatically and says so in
 * a small note — the button never silently dies on 1 Jan 2027.
 * Tapping while playing stops playback. After a failure the button
 * stays tappable (P5 #8) — tapping retries the read-aloud instead
 * of staying disabled for that message.
 */
export default function ListenButton({
  text,
  compact = false,
}: {
  text: string;
  /** UX item 12: ghost/sm style matching the message action row. */
  compact?: boolean;
}) {
  const [state, setState] = useState<
    "idle" | "loading" | "playing" | "error"
  >("idle");
  const [source, setSource] = useState<"gemini" | "browser" | null>(null);
  const handleRef = useRef<ReadAloudHandle | null>(null);

  const stop = useCallback(() => {
    handleRef.current?.stop();
    handleRef.current = null;
    setState("idle");
    setSource(null);
  }, []);

  useEffect(() => stop, [stop]);

  const handleClick = useCallback(async () => {
    if (state === "playing" || state === "loading") {
      stop();
      return;
    }

    if (!text.trim()) return;

    // No pre-gate on browser speech: Gemini TTS plays through
    // <audio> and works even where speechSynthesis is missing.
    // startReadAloud throws only when no voice path works at all,
    // and the catch below turns that into "Voice unavailable".
    setState("loading");
    setSource(null);

    try {
      const handle = await startReadAloud(text, () => {
        handleRef.current = null;
        setState("idle");
        setSource(null);
      });
      handleRef.current = handle;
      setSource(handle.source);
      setState("playing");
    } catch {
      setState("error");
    }
  }, [state, stop, text]);

  const label =
    state === "playing"
      ? "Stop"
      : state === "loading"
        ? "Loading voice…"
        : state === "error"
          ? "Voice unavailable"
          : "Listen";

  return (
    <span className="inline-flex items-center gap-1.5">
      <Button
        variant={compact ? "ghost" : "secondary"}
        size={compact ? "sm" : "lg"}
        type="button"
        onClick={() => void handleClick()}
        aria-label={label}
        title={
          state === "playing"
            ? "Stop reading aloud"
            : "Listen to this reply"
        }
        className={
          compact
            ? "gap-1 rounded-lg px-2 text-micro text-zinc-400 hover:bg-gold/10 hover:text-gold-hover"
            : "tap-target"
        }
      >
        {state === "playing" ? (
          <Square
            className="h-4 w-4"
            fill="currentColor"
            aria-hidden="true"
          />
        ) : (
          <Volume2 className="h-4 w-4" aria-hidden="true" />
        )}
        <span>{label}</span>
      </Button>
      {state === "playing" && source === "browser" ? (
        <span className="text-micro text-zinc-400">
          Browser voice — Gemini voice unavailable
        </span>
      ) : null}
    </span>
  );
}
