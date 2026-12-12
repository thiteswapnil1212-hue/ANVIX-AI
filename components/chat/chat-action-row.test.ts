import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Regression test for the unclickable chat action buttons
// (audit 2026-11-29, fixed 2026-11-29; mechanism REMOVED by the
// 2026-11-30 chat UI rebuild, P3). No jsdom in this suite, so the
// browser probe is the real proof; this pins the mechanism the
// probe verifies, so a later edit cannot silently break it.
//
// The OLD mechanism: on desktop the action row collapsed to
// `sm:max-h-0 overflow-hidden`, and the collapsed buttons' centers
// landed OUTSIDE the message article, in the virtualizer row
// wrapper's bottom padding — so the wrapper had to be a named
// Tailwind group (group/row) and the row + buttons had to expand on
// its hover/focus-within too.
//
// The NEW mechanism (P3 rebuild): the action row is ALWAYS visible
// in-flow — no collapse, no hover-reveal, no named group, no
// overflow room in the wrapper. The trap cannot recur because
// there is nothing to collapse.
const messageList = readFileSync(
  new URL("./MessageList.tsx", import.meta.url),
  "utf8"
);
const bubble = readFileSync(
  new URL("./ChatMessageBubble.tsx", import.meta.url),
  "utf8"
);
const actions = readFileSync(
  new URL("./MessageActions.tsx", import.meta.url),
  "utf8"
);
const copyButton = readFileSync(
  new URL("./CopyButton.tsx", import.meta.url),
  "utf8"
);
const listenButton = readFileSync(
  new URL("./ListenButton.tsx", import.meta.url),
  "utf8"
);

test("chat action row: no collapse and no hover-reveal remain", () => {
  assert.ok(
    !bubble.includes("sm:max-h-0"),
    "bubble must not collapse the action row"
  );
  assert.ok(
    !bubble.includes("group-hover/message:opacity-100"),
    "bubble must not hide actions until hover"
  );
  assert.ok(
    !bubble.includes("group-hover/row"),
    "bubble must not depend on the row wrapper group"
  );
  assert.ok(
    !bubble.includes("sm:opacity-0"),
    "bubble must not hide actions on desktop"
  );
  assert.ok(
    !messageList.includes("group/row"),
    "row wrapper must not be a named group anymore"
  );
});

test("chat action row: actions render in-flow, always visible", () => {
  assert.ok(
    bubble.includes("<MessageActions"),
    "bubble must render the action row"
  );
  assert.ok(
    actions.includes("mt-3 flex gap-2"),
    "action row must be in-flow (no collapse wrapper)"
  );
  for (const label of ["Branch", "Compare", "CopyButton", "ListenButton"]) {
    assert.ok(
      actions.includes(label),
      `action row must include ${label}`
    );
  }
});

test("chat action row: buttons have a 44px hit area", () => {
  for (const [name, source] of [
    ["MessageActions", actions],
    ["CopyButton", copyButton],
    ["ListenButton", listenButton],
  ] as const) {
    assert.ok(
      source.includes("min-h-11") || source.includes('size="lg"'),
      `${name} buttons must be 44px tall (min-h-11, or Button size="lg" which is h-11)`
    );
  }
});

test("chat action row: row wrapper keeps only a modest gap", () => {
  assert.ok(
    messageList.includes("pb-4 sm:pb-6"),
    "wrapper padding must be a plain inter-row gap, not collapse room"
  );
  assert.ok(
    !messageList.includes("pb-7") && !messageList.includes("pb-9"),
    "wrapper must not reserve the old collapse overflow room"
  );
});

test("chat action row: Edit (user) and Regenerate (assistant) buttons exist", () => {
  assert.ok(
    actions.includes("onEdit"),
    "MessageActions must offer an Edit handler (Wave 1 feature 1)"
  );
  assert.ok(
    actions.includes("Edit message"),
    "Edit button must be labelled for screen readers"
  );
  assert.ok(
    actions.includes("onRegenerate"),
    "MessageActions must offer a Regenerate handler (Wave 1 feature 1)"
  );
  assert.ok(
    actions.includes("Regenerate answer"),
    "Regenerate button must be labelled for screen readers"
  );
  assert.ok(
    actions.includes("regenerateDisabled"),
    "Regenerate must disable at the per-conversation cap"
  );
});

test("chat action row: Pin toggle exists for both roles", () => {
  assert.ok(
    actions.includes("onTogglePin"),
    "MessageActions must offer a Pin toggle (Wave 1 feature 3)"
  );
  assert.ok(
    actions.includes("Pin message"),
    "Pin button must be labelled for screen readers"
  );
  assert.ok(
    actions.includes("aria-pressed"),
    "Pin button must expose its pressed state"
  );
});
