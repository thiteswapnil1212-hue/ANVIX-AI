import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit A5 item 33: "Fast" is both a chat mode and a thinking level,
// so with Fast mode on the control read "Thinking effort: Off.
// Activate to switch to Fast." — as if Fast were not active. Every
// label must qualify the level as *thinking*. No jsdom in this suite,
// so — like the other source-pin tests — these pin the labels in
// source; the live check verifies the behaviour (pick Fast mode, read
// the composer button: "Thinking: Off", and its tooltip).
const control = readFileSync(
  new URL("./ThinkingControl.tsx", import.meta.url),
  "utf8"
);

test("A5 item 33: the thinking control never says bare 'switch to Fast'", () => {
  assert.ok(
    !control.includes("Activate to switch to"),
    "the aria-label must not say 'switch to Fast' — it reads as a mode switch"
  );
  assert.ok(
    !control.includes("Think: {THINKING_LABELS[thinking]}"),
    "the visible label must say 'Thinking:', not 'Think:'"
  );
  assert.ok(
    control.includes("Thinking: {THINKING_LABELS[thinking]}"),
    "the visible label must name the control as thinking effort"
  );
  assert.ok(
    control.includes("Tap for ${THINKING_LABELS[next]} thinking."),
    "the next-level action must be qualified as thinking in both the title and the aria-label"
  );
});
