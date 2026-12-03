"use client";

import { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { mapSpeechError } from "@/lib/chat/dictation";

/**
 * Dictation (Wave 2) — browser speech recognition into the composer.
 *
 * Tap the mic, speak, final results append to the composer; tap
 * again to stop. No audio is recorded or uploaded — the browser's
 * own engine does the recognition, and no token, model or session
 * is involved (unlike the Gemini Live voice button next to it).
 *
 * - Feature-detects `SpeechRecognition` / `webkitSpeechRecognition`;
 *   when unsupported (e.g. Firefox, iOS Safari) the mic still
 *   renders, muted — tapping it says so instead of silently doing
 *   nothing (F1: the composer mic must never be a silent no-op).
 *   HTTPS + a user gesture are required by the API; the tap is the
 *   gesture.
 * - `continuous: true, interimResults: true, lang: "en-IN"` with a
 *   one-time `en-US` fallback if the engine rejects the language.
 * - Interim results stream as a live "Listening…" line under the
 *   composer (via `onInterim`); only FINAL results are committed to
 *   the composer (via `onFinalTranscript`). Interim never lands in
 *   the textarea, so text the user typed is never overwritten by a
 *   half-recognised phrase.
 * - If the engine ends early (e.g. a silence pause) while the user
 *   still wants to listen, recognition restarts. Errors stop it and
 *   report through `onError` with a mic-specific message.
 */

interface DictationButtonProps {
  /** A final transcript chunk — ChatInput appends it to the composer. */
  onFinalTranscript: (text: string) => void;
  /** Live interim text ("" when nothing is being heard). */
  onInterim: (text: string) => void;
  /** A user-facing error line, or null to clear it. */
  onError: (message: string | null) => void;
  disabled?: boolean;
}

type DictationRecognitionConstructor = new () => DictationRecognition;

/**
 * Minimal Web Speech API surface. TS's lib.dom ships the result
 * types (`SpeechRecognitionResult`, `SpeechRecognitionResultList`)
 * but not the `SpeechRecognition` interface itself or its event
 * types — so the missing surface is declared here instead of
 * pulling in a types package for one button.
 */
interface DictationRecognitionResultEvent {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface DictationRecognitionErrorEvent {
  error: string;
}

interface DictationRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: DictationRecognitionResultEvent) => void) | null;
  onerror: ((event: DictationRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getRecognitionConstructor(): DictationRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & {
    SpeechRecognition?: DictationRecognitionConstructor;
    webkitSpeechRecognition?: DictationRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export default function DictationButton({
  onFinalTranscript,
  onInterim,
  onError,
  disabled = false,
}: DictationButtonProps) {
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<DictationRecognition | null>(null);
  // The user's intent: true from tap-start until tap-stop or a
  // fatal error. The engine's `onend` fires on pauses too, so the
  // restart decision reads this, not the recognition's own state.
  const wantListeningRef = useRef(false);
  const langRef = useRef("en-IN");
  const triedFallbackLangRef = useRef(false);
  // Callbacks change identity per ChatInput render; the recognition
  // event handlers read them through refs so a restart never uses a
  // stale closure. Updated in an effect (never during render).
  const callbacksRef = useRef({ onFinalTranscript, onInterim, onError });
  useEffect(() => {
    callbacksRef.current = { onFinalTranscript, onInterim, onError };
  });

  const stopRecognition = () => {
    wantListeningRef.current = false;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // Already stopped — nothing to do.
      }
    }
    callbacksRef.current.onInterim("");
    setListening(false);
  };

  const startRecognition = () => {
    const Constructor = getRecognitionConstructor();
    // Unreachable from the button (toggle reports it first), but a
    // constructor that vanishes between render and tap must still
    // explain itself instead of leaving a pulsing "listening" state
    // over a recognition that never started.
    if (!Constructor) {
      callbacksRef.current.onError(
        "Dictation isn't supported in this browser — try Chrome on desktop or Android."
      );
      stopRecognition();
      return;
    }
    let recognition: DictationRecognition;
    try {
      recognition = new Constructor();
    } catch {
      // F1: constructing the engine can throw (e.g. a start racing
      // another start) — report it, don't silently stop.
      callbacksRef.current.onError("Dictation did not work — try again.");
      stopRecognition();
      return;
    }
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = langRef.current;

    recognition.onresult = (event) => {
      let interim = "";
      const finals: string[] = [];
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finals.push(result[0].transcript);
        } else {
          interim += result[0].transcript;
        }
      }
      // Final results commit one chunk at a time; interim streams live.
      for (const chunk of finals) {
        if (chunk.trim()) {
          callbacksRef.current.onFinalTranscript(chunk);
        }
      }
      callbacksRef.current.onInterim(interim.trim());
    };

    recognition.onerror = (event) => {
      const code = event.error;
      // One language fallback: en-IN rejected → retry once in en-US.
      if (
        code === "language-not-supported" &&
        langRef.current === "en-IN" &&
        !triedFallbackLangRef.current
      ) {
        triedFallbackLangRef.current = true;
        langRef.current = "en-US";
        try {
          recognition.stop();
        } catch {
          // Already stopped.
        }
        recognitionRef.current = null;
        if (wantListeningRef.current) startRecognition();
        return;
      }
      const message = mapSpeechError(code);
      if (message) callbacksRef.current.onError(message);
      stopRecognition();
    };

    recognition.onend = () => {
      // The engine ends on pauses even with continuous=true. If the
      // user still wants to listen, restart; a user stop or an error
      // already cleared wantListening, so this is a no-op then.
      if (!wantListeningRef.current) return;
      recognitionRef.current = null;
      startRecognition();
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      // start() throws if called twice in a row — F1: that used to
      // stop silently with the mic showing nothing. Say so.
      callbacksRef.current.onError("Dictation did not work — try again.");
      stopRecognition();
    }
  };

  const toggle = () => {
    if (disabled) return;
    if (listening) {
      stopRecognition();
      return;
    }
    // F1: no working engine here (Firefox, iOS Safari) — say so
    // under the composer instead of rendering nothing / doing
    // nothing. The mic is never a silent no-op.
    if (!getRecognitionConstructor()) {
      callbacksRef.current.onError(
        "Dictation isn't supported in this browser — try Chrome on desktop or Android."
      );
      return;
    }
    callbacksRef.current.onError(null);
    langRef.current = "en-IN";
    triedFallbackLangRef.current = false;
    wantListeningRef.current = true;
    setListening(true);
    startRecognition();
  };

  // Unmount mid-dictation: stop the engine so the mic does not keep
  // listening after the composer is gone.
  useEffect(() => {
    return () => {
      wantListeningRef.current = false;
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        try {
          recognition.stop();
        } catch {
          // Already stopped.
        }
      }
    };
  }, []);

  // F1: the mic always renders. Where dictation is unsupported the
  // button stays tappable and reports it (see toggle) — a missing
  // mic left the user with no mic and no explanation.
  const supported = getRecognitionConstructor() !== null;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={toggle}
      aria-label={
        listening
          ? "Stop dictation"
          : supported
            ? "Dictate with your voice"
            : "Dictation is not supported in this browser"
      }
      aria-pressed={listening}
      title={
        listening
          ? "Stop dictation"
          : supported
            ? "Dictate — speak and your words appear in the composer"
            : "Dictation isn't supported in this browser — try Chrome on desktop or Android"
      }
      className={`
        tap-target
        mb-0.5 flex h-11 w-11 shrink-0
        items-center justify-center rounded-xl
        transition-colors
        focus-visible:outline-none
        focus-visible:ring-2
        focus-visible:ring-[#D4AF37]/60
        disabled:cursor-not-allowed
        disabled:opacity-40
        ${
          listening
            ? "bg-red-500/15 text-red-300 hover:bg-red-500/25"
            : supported
              ? "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
              : "text-zinc-600 opacity-60 hover:bg-zinc-800/70 hover:text-zinc-400"
        }
      `}
    >
      <Mic
        className={`h-[18px] w-[18px] ${listening ? "animate-pulse" : ""}`}
        strokeWidth={1.8}
        aria-hidden="true"
      />
    </button>
  );
}
