import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Regression test for the unclickable chat action buttons
// (audit 2026-11-29, fixed 2026-11-29). No jsdom in this suite,
// so the browser probe (scroll-probe-audit-buttons/probe-buttons.js)
// is the real proof; this pins the mechanism the probe verifies,
// so a later edit cannot silently break one half of it.
//
// The mechanism: on desktop the action row collapses to
// `sm:max-h-0 overflow-hidden`, and the collapsed buttons' centers
// land OUTSIDE the message article, in the virtualizer row
// wrapper's bottom padding. A pointer arriving directly at a button
// therefore never hovers the article, the row never expands, and
// the wrapper itself swallows the click. The fix is a second
// trigger: the row wrapper is a named Tailwind group, and the
// action row (plus the opacity-0 Branch/Copy buttons) also expands
// on that group's hover/focus-within.
const messageList = readFileSync(new URL("./MessageList.tsx", import.meta.url), "utf8");
const bubble = readFileSync(new URL("./ChatMessageBubble.tsx", import.meta.url), "utf8");

function rowGroupName(): string {
  const match = messageList.match(
    /className="group\/([A-Za-z0-9_-]+) absolute left-0 top-0 w-full pb-7 sm:pb-9"/
  );
  assert.ok(match, "row wrapper must be a named group (group/<name>)");
  return match[1];
}

test("chat action row: the virtualizer row wrapper is a named group", () => {
  assert.equal(rowGroupName(), "row");
});

test("chat action row: the collapsed row also expands on the wrapper group", () => {
  const group = rowGroupName();
  // The collapse itself stays: the fix adds a trigger, it does not
  // delete the collapse (rows keep their compact height).
  assert.ok(
    bubble.includes("sm:max-h-0") && bubble.includes("overflow-hidden"),
    "action row must stay collapsed (sm:max-h-0 overflow-hidden) when idle"
  );
  assert.ok(
    bubble.includes(`sm:group-hover/${group}:max-h-12`),
    `action row must expand on group-hover/${group}`
  );
  assert.ok(
    bubble.includes(`sm:group-focus-within/${group}:max-h-12`),
    `action row must expand on group-focus-within/${group}`
  );
});

test("chat action row: the opacity-0 buttons also reveal on the wrapper group", () => {
  const group = rowGroupName();
  // Branch and Copy are opacity-0 until hover; Listen and Compare
  // carry no opacity rule (they are only clipped), so only the
  // first two need the extra variant — count both occurrences.
  const occurrences = bubble.split(`sm:group-hover/${group}:opacity-100`).length - 1;
  assert.equal(
    occurrences,
    2,
    `Branch and Copy must each reveal on group-hover/${group} (found ${occurrences})`
  );
});
