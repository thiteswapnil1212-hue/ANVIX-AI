import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-11: the floating "Load earlier" pill can no longer overlap the
// pinned strip. The pill used to be absolutely positioned against
// the outer column (top-3), i.e. over the strip whenever both were
// visible. It now lives in a scroll-area wrapper that sits BELOW
// the strip in the flex column, so its top-3 is measured from the
// scroll area, not the top of the list. Visual-only fix; no
// screenshots in this lane, so these pin the DOM order the live
// check verifies (pin a message, scroll up to reveal "Load earlier"
// — the pill sits below the strip, never on it).
const messageList = readFileSync(
  new URL("./MessageList.tsx", import.meta.url),
  "utf8"
);

const wrapperOpen = messageList.indexOf(
  '<div className="relative flex min-h-0 flex-1 flex-col">'
);
const pill = messageList.indexOf("Load earlier messages");
const strip = messageList.indexOf("Pinned strip (Wave 1 feature 3)");
const bottomFade = messageList.indexOf("{/* Bottom edge fade */}");

test("P2-11: a scroll-area wrapper exists below the pinned strip", () => {
  assert.ok(wrapperOpen !== -1, "the scroll-area wrapper must exist");
  assert.ok(strip !== -1, "the pinned strip must exist");
  assert.ok(
    strip < wrapperOpen,
    "the pinned strip must come BEFORE the wrapper in JSX order"
  );
});

test("P2-11: the Load earlier pill is inside the wrapper, not the outer column", () => {
  assert.ok(pill !== -1, "the Load earlier pill must exist");
  assert.ok(
    pill > wrapperOpen,
    "the pill must come AFTER the wrapper opens, so it is positioned against the scroll area"
  );
  assert.ok(
    pill < bottomFade,
    "the pill must come BEFORE the bottom fade, so it is inside the wrapper"
  );
  // The pill's own top offset is unchanged (top-3, md:top-14) —
  // the fix is the new containing block, not a magic number.
  assert.ok(
    messageList.includes("absolute left-1/2 top-3 z-30"),
    "the pill keeps its top-3 offset, now measured from the scroll area"
  );
});

test("P2-11: the top fade is anchored to the scroll area too", () => {
  const fade = messageList.indexOf("{/* Top edge fade */}");
  assert.ok(fade !== -1, "the top fade must exist");
  assert.ok(
    fade > wrapperOpen && fade < bottomFade,
    "the top fade must sit inside the wrapper, below the strip"
  );
});

test("P2-11: the bottom fade and Jump pill stay anchored to the outer column", () => {
  const jump = messageList.indexOf("{/* Jump to latest */}");
  assert.ok(bottomFade !== -1 && jump !== -1, "bottom overlays must exist");
  assert.ok(
    bottomFade > wrapperOpen && jump > bottomFade,
    "the bottom fade and Jump pill stay after the wrapper, at the true bottom"
  );
});

test("P2-11: the known-wart comment is gone", () => {
  assert.ok(
    !messageList.includes("can overlap the strip when"),
    "the stale overlap wart note must not survive the fix"
  );
});
