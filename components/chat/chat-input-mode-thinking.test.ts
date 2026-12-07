import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// F-P2-4 (model / thinking coupling): picking Deep silently set
// Thinking Deep, and Deep -> Thinking Off -> Fast left Thinking at
// Off (Fast's default) with nothing in the labels explaining either
// change. Mode and thinking are now independent controls: thinking
// changes only via the Thinking control, still defaults from the
// mode on first load, and both persist independently. No jsdom in
// this suite, so — like the other source-pin tests — these pin the
// mechanism in source; the live check verifies the behaviour (pick
// Deep, set Thinking Off, pick Fast — Thinking still reads Off).
const chatInput = readFileSync(
  new URL("./ChatInput.tsx", import.meta.url),
  "utf8"
);
const modeControl = readFileSync(
  new URL("./ModeControl.tsx", import.meta.url),
  "utf8"
);
const chatModes = readFileSync(
  new URL("../../lib/chat-modes.ts", import.meta.url),
  "utf8"
);

test("F-P2-4: picking a mode never touches the thinking level", () => {
  const handlerAt = chatInput.indexOf("function handleModeSelect");
  assert.ok(handlerAt !== -1, "handleModeSelect must exist");
  const handlerBody = chatInput.slice(handlerAt, handlerAt + 800);
  assert.ok(
    handlerBody.includes("setSelectedMode(mode.id);"),
    "picking a mode must still set the mode"
  );
  assert.ok(
    !handlerBody.includes("setThinking("),
    "picking a mode must not set thinking — the level stays exactly as the user set it"
  );
  // Thinking still has exactly one writer besides first-load init.
  const thinkingSelectAt = chatInput.indexOf(
    "function handleThinkingSelect"
  );
  assert.ok(thinkingSelectAt !== -1, "handleThinkingSelect must exist");
  const thinkingSelectBody = chatInput.slice(
    thinkingSelectAt,
    thinkingSelectAt + 300
  );
  assert.ok(
    thinkingSelectBody.includes("setThinking(choice);"),
    "the Thinking control must still be the way thinking changes"
  );
});

test("F-P2-4: thinking still defaults from the mode on first load", () => {
  assert.ok(
    chatInput.includes("defaultThinkingForMode(modeId)"),
    "first load with no stored thinking must still fall back to the mode's default"
  );
  assert.ok(
    chatInput.includes(
      'window.localStorage.setItem(THINKING_STORAGE_KEY, thinking)'
    ),
    "the thinking choice must still persist independently of the mode"
  );
});

test("F-P2-4: no doc still claims a mode change resets thinking", () => {
  assert.ok(
    !modeControl.includes("resets thinking to that mode's default"),
    "ModeControl must not claim a mode change resets thinking"
  );
  assert.ok(
    !chatModes.includes("changing mode resets thinking to that mode's default"),
    "the chat-modes header must not claim a mode change resets thinking"
  );
});
