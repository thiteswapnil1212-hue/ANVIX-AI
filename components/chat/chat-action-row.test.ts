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
// The P3 mechanism: the action row is ALWAYS visible in-flow —
// no collapse, no hover-reveal, no named group, no overflow room
// in the wrapper. The trap cannot recur because there is
// nothing to collapse.
//
// UX item 12 (2026-12-13) supersedes "always visible" on
// hover-capable devices only: the row is compact ghost buttons
// that fade in on message hover / focus-within, and stay
// visible on touch. It is still always in-flow at full height
// (opacity only, never max-height/visibility collapse), so the
// unclickable-buttons trap still cannot recur.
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

test("chat action row: no collapse remains (opacity reveal only)", () => {
  assert.ok(
    !bubble.includes("sm:max-h-0"),
    "bubble must not collapse the action row"
  );
  assert.ok(
    bubble.includes("group/message"),
    "bubble article must carry the named group the row reveals on"
  );
  assert.ok(
    actions.includes("[@media(hover:hover)]:opacity-0"),
    "row must hide only on hover-capable devices (touch stays visible)"
  );
  assert.ok(
    actions.includes("[@media(hover:hover)]:group-hover/message:opacity-100"),
    "row must reveal on message hover"
  );
  assert.ok(
    actions.includes("focus-within:opacity-100"),
    "row must reveal for keyboard focus inside it"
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

test("chat action row: actions render in-flow at full height", () => {
  assert.ok(
    bubble.includes("<MessageActions"),
    "bubble must render the action row"
  );
  assert.ok(
    actions.includes("mt-1.5 flex flex-wrap items-center gap-0.5"),
    "action row must be in-flow and compact (no collapse wrapper)"
  );
  assert.ok(
    !actions.includes("max-h-0") && !actions.includes("overflow-hidden"),
    "reveal must be opacity-only, never a height collapse"
  );
  for (const label of ["Branch", "Compare", "CopyButton", "ListenButton"]) {
    assert.ok(
      actions.includes(label),
      `action row must include ${label}`
    );
  }
});

test("chat action row: compact ghost buttons (UX item 12)", () => {
  assert.ok(
    actions.includes('variant="ghost" size="sm"'),
    "MessageActions buttons must be compact ghost buttons"
  );
  assert.ok(
    !actions.includes("tap-target"),
    "MessageActions must not force the 44px boxed hit area anymore"
  );
  // Copy/Listen got the same treatment via their `compact` prop
  // (coordinator follow-up): the row uses compact ghost/sm, while
  // their default 44px size remains for other surfaces (code
  // header copy).
  assert.ok(
    actions.includes("<ListenButton text={content} compact />") &&
      actions.includes('label="Copy" compact'),
    "action row must use compact Copy/Listen"
  );
  for (const [name, source] of [
    ["CopyButton", copyButton],
    ["ListenButton", listenButton],
  ] as const) {
    assert.ok(
      source.includes("compact") && source.includes('"sm"'),
      `${name} must offer the compact ghost/sm style`
    );
    assert.ok(
      source.includes("min-h-11") || source.includes('"lg"'),
      `${name} default must stay 44px tall for non-row surfaces`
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
