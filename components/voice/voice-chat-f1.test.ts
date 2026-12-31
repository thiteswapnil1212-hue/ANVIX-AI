import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// F1 (2026-12-03): dictation is THE composer mic (it works in real
// Chrome; Live cannot connect for this API key), and Live fails fast
// and honestly instead of hanging.
//
// No jsdom in this suite, so the browser probe is the real proof;
// these tests pin the mechanism the probe verifies, so a later edit
// cannot silently break it (same pattern as P5 dead-ends).
const chatInput = readFileSync(
  new URL("../chat/ChatInput.tsx", import.meta.url),
  "utf8"
);
const dictationButton = readFileSync(
  new URL("../chat/DictationButton.tsx", import.meta.url),
  "utf8"
);

test("F1: the composer has exactly one mic — dictation, not Live", () => {
  assert.ok(
    chatInput.includes("DictationButton"),
    "the composer mic must be dictation"
  );
  assert.ok(
    !chatInput.includes("VoiceChatButton"),
    "the Live compact mic must not sit in the composer next to dictation — two identical mics, one of which cannot connect, is the reported bug"
  );
});

test("F1: dictation never fails silently — start/constructor errors report", () => {
  assert.ok(
    !dictationButton.includes("if (!getRecognitionConstructor()) return null;"),
    "the mic must not vanish where SpeechRecognition is unsupported"
  );
  assert.ok(
    dictationButton.includes(
      "Dictation isn't supported in this browser — try Chrome on desktop or Android."
    ),
    "an unsupported tap must explain itself under the composer"
  );
  assert.ok(
    dictationButton.includes(
      'callbacksRef.current.onError("Dictation did not work — try again.");'
    ),
    "a throwing recognition start/constructor must report, not stop silently"
  );
});

test("F1: dead VoiceChatButton stays deleted (audit 2026-12-31)", () => {
  assert.ok(
    !existsSync(new URL("./VoiceChatButton.tsx", import.meta.url)),
    "the unwired Live button was deleted; re-adding it needs a wired, tested surface"
  );
});
