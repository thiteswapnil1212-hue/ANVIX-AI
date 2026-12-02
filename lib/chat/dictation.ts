/**
 * Dictation (Wave 2) — pure helpers. The button itself owns the
 * SpeechRecognition lifecycle and is proven live; only these two
 * functions are unit-testable.
 */

/**
 * Append a dictated chunk to the composer's existing text. A space
 * joins them when the existing text does not already end in
 * whitespace. Empty sides pass through unchanged — an empty
 * transcript never adds a stray space, and dictating into an empty
 * composer never prefixes one.
 */
export function appendDictation(existing: string, transcript: string): string {
  const chunk = transcript.trim();
  if (!chunk) return existing;
  if (!existing) return chunk;
  return /\s$/.test(existing) ? existing + chunk : `${existing} ${chunk}`;
}

/**
 * Map a SpeechRecognition error code to the message shown under
 * the composer. Mic errors get mic-specific messages (P5 #8
 * precedent) — never a model message. Unknown codes fall back to
 * a generic line; `no-speech` and `aborted` are silent (the user
 * just paused or stopped — not an error worth showing).
 */
export function mapSpeechError(code: string): string | null {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access denied — allow the mic and try again.";
    case "no-speech":
    case "aborted":
      return null;
    case "audio-capture":
      return "No microphone found — check your microphone and try again.";
    case "network":
      return "Speech recognition is unavailable right now — check your connection and try again.";
    case "language-not-supported":
      return "This language is not supported for dictation on this browser.";
    default:
      return "Dictation did not work — try again.";
  }
}
