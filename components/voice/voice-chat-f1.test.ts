import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
const voiceButton = readFileSync(
  new URL("./VoiceChatButton.tsx", import.meta.url),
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

test("F1: a Live connect that never settles counts as failed in 20s", () => {
  assert.ok(
    voiceButton.includes("withTimeout("),
    "the connect must race a timeout"
  );
  assert.ok(
    voiceButton.includes("LIVE_CONNECT_TIMEOUT_MS"),
    "the connect timeout must be the shared 20s constant"
  );
  assert.ok(
    voiceButton.includes("invalidateConnectAttempts()"),
    "giving up must retire in-flight attempts so a late connect cannot resurrect a dead session"
  );
  assert.ok(
    voiceButton.includes("attempt !== connectAttemptRef.current"),
    "stale connect callbacks (open/message/error/close) must be ignored"
  );
});

test("F1: the Live token fetch cannot hang or leak the held mic", () => {
  assert.ok(
    voiceButton.includes("AbortSignal.timeout(LIVE_TOKEN_TIMEOUT_MS)"),
    "the token fetch must abort after 15s"
  );
  assert.ok(
    voiceButton.includes(
      '"Voice chat is not available right now. Please try again."'
    ),
    "a throwing token fetch must land on a plain message, not escape startSession"
  );
});

test("F1: a local audio failure must not burn a fallback token", () => {
  const fallbackLine = voiceButton.indexOf(
    "Could not connect with ${first.model}. Trying the fallback voice model…"
  );
  const startMicCall = voiceButton.indexOf("await startMic(session, stream)");
  assert.ok(fallbackLine > -1, "the fallback chain must stay");
  assert.ok(
    startMicCall > fallbackLine,
    "startMic must run after the connect/fallback block, not inside it — an audio failure is not a model failure"
  );
  assert.ok(
    voiceButton.includes(
      '"Could not start the microphone — check it and try again."'
    ),
    "an audio-setup failure after a won session must say so in mic terms"
  );
});
