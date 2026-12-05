import test from "node:test";
import assert from "node:assert/strict";

import {
  PACED_REVEAL_CHARS_PER_TICK,
  advanceDisplayedContent,
} from "./paced-reveal.ts";

test("paced reveal rate is 600 chars/s (60 chars per 100 ms tick)", () => {
  // Pacer-600 lane (2026-12-05): raised from 300 chars/s per the
  // ranked speed plan — a 1,237-char Groq burst becomes fully
  // visible in ~2 s instead of ~4 s.
  assert.equal(PACED_REVEAL_CHARS_PER_TICK, 60);
});

test("paced reveal shows a short arrival in full on the first tick", () => {
  assert.equal(
    advanceDisplayedContent({ arrived: "56.", displayed: "" }),
    "56."
  );
  assert.equal(
    advanceDisplayedContent({
      arrived: "x".repeat(PACED_REVEAL_CHARS_PER_TICK),
      displayed: "",
    }),
    "x".repeat(PACED_REVEAL_CHARS_PER_TICK)
  );
});

test("paced reveal advances a burst by exactly one tick at a time", () => {
  // A Groq Deep dump: the whole answer arrives at once (live
  // 2026-11-28: 1,237 chars in ~1.1 s). The display must ease
  // toward it at a steady rate, not show it whole.
  const arrived = "a".repeat(1237);
  let displayed = "";
  for (let tick = 1; tick <= 3; tick++) {
    displayed = advanceDisplayedContent({ arrived, displayed });
    assert.equal(displayed.length, tick * PACED_REVEAL_CHARS_PER_TICK);
  }
  // The display is always a prefix of the arrived text.
  assert.ok(arrived.startsWith(displayed));
});

test("paced reveal tracks a slow stream with no artificial lag", () => {
  // A gradual stream (e.g. Gemini): each tick brings less than the
  // cap, so the display shows everything that arrived.
  let displayed = "";
  for (const chunk of ["Hello, ", "this is ", "a slow reply."]) {
    const arrived = displayed + chunk;
    displayed = advanceDisplayedContent({ arrived, displayed });
    assert.equal(displayed, arrived);
  }
});

test("paced reveal never exceeds the arrived text", () => {
  assert.equal(
    advanceDisplayedContent({ arrived: "abc", displayed: "abc" }),
    "abc"
  );
  assert.equal(
    advanceDisplayedContent({ arrived: "abc", displayed: "abcd" }),
    "abc"
  );
});

test("paced reveal restarts when the arrived text is not an extension", () => {
  assert.equal(
    advanceDisplayedContent({ arrived: "new answer", displayed: "old" }),
    "new answer"
  );
});

test("paced reveal of a long burst takes many ticks at the fixed rate", () => {
  // 7,500 chars (≈1,250 words) at 60 chars/tick: the display needs
  // 125 ticks to catch up — so during a 2 s Groq burst ~1,200
  // chars are visible and the rest flushes at commit. That flush
  // is the spec (never leave the user waiting for arrived text);
  // the paced part is the steady flow while the stream is alive.
  const arrived = "w".repeat(7500);
  let displayed = "";
  for (let tick = 0; tick < 20; tick++) {
    displayed = advanceDisplayedContent({ arrived, displayed });
  }
  assert.equal(displayed.length, 20 * PACED_REVEAL_CHARS_PER_TICK);
  assert.ok(displayed.length < arrived.length);
});
