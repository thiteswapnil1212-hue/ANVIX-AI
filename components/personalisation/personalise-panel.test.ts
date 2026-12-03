import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2 dismiss + transparency (2026-12-03): the dismiss affordance
// on home chips and template rows, and the transparency-only
// Personalise panel (own labels + Clear, no forms).
//
// No jsdom in this suite, so — like the P0b/P3/P5/P6 tests —
// these pin the mechanism in source; the live check verifies the
// behaviour (tap ×, the chip sinks; open Personalise, the labels
// show; Clear wipes them).
const panel = readFileSync(
  new URL("./PersonalisePanel.tsx", import.meta.url),
  "utf8"
);
const sidebar = readFileSync(
  new URL("../chat/ChatSidebar.tsx", import.meta.url),
  "utf8"
);
const chatLayout = readFileSync(
  new URL("../chat/ChatLayout.tsx", import.meta.url),
  "utf8"
);
const templatePicker = readFileSync(
  new URL("../chat/TemplatePicker.tsx", import.meta.url),
  "utf8"
);

test("Personalise panel shows the user's own labels", () => {
  assert.ok(
    panel.includes("topTopicLabels"),
    "the panel must read labels from the local store"
  );
  assert.ok(
    panel.includes("Why am I seeing this?"),
    "the panel must carry the transparency heading"
  );
  assert.ok(
    panel.includes('aria-label="Inferred topics"'),
    "the label list must be labelled for assistive tech"
  );
});

test("Personalise panel states the empty state plainly", () => {
  assert.ok(
    panel.includes("Nothing inferred yet — it learns as you chat"),
    "no labels yet must say so plainly"
  );
});

test("Personalise panel is transparency-only: Clear, no forms", () => {
  assert.ok(
    panel.includes("clearSignalStore()"),
    "Clear must wipe the local signal store"
  );
  assert.ok(
    panel.includes("Clear suggestions data"),
    "the Clear button must be labelled as data-clearing"
  );
  assert.ok(
    panel.includes('disabled={!hasSignals}'),
    "Clear must be disabled when there is nothing to clear"
  );
  assert.ok(!panel.includes("<form"), "the panel must contain no form");
  assert.ok(!panel.includes("<input"), "the panel must contain no input");
  assert.ok(
    !panel.includes("<textarea"),
    "the panel must contain no textarea"
  );
  assert.ok(
    !panel.toLowerCase().includes("type your interests"),
    "the panel must never ask for interests"
  );
});

test("Personalise panel is dismissible (Esc / close / outside)", () => {
  assert.ok(
    panel.includes('"Escape"'),
    "Esc must close the panel"
  );
  assert.ok(
    panel.includes('aria-label="Close"'),
    "the panel must have a close button"
  );
  assert.ok(
    panel.includes('aria-label="Close personalise panel"'),
    "tapping outside (the backdrop) must close the panel"
  );
  assert.ok(
    panel.includes('role="dialog"'),
    "the panel must be a labelled dialog"
  );
});

test("sidebar carries the Personalise entry point and renders the panel", () => {
  assert.ok(
    sidebar.includes("Personalise"),
    "the sidebar must show a Personalise entry"
  );
  assert.ok(
    sidebar.includes("Why am I seeing this?"),
    "the entry must say what it explains"
  );
  assert.ok(
    sidebar.includes("<PersonalisePanel"),
    "the sidebar must render the panel"
  );
  assert.ok(
    sidebar.includes("personaliseOpen"),
    "the sidebar must own the panel open state"
  );
});

test("home chips carry a dismiss affordance wired to the store", () => {
  assert.ok(
    chatLayout.includes("Not interested in"),
    "each home chip must have a labelled dismiss button"
  );
  assert.ok(
    chatLayout.includes("handleDismissTemplate"),
    "dismissing a chip must have a handler"
  );
  assert.ok(
    chatLayout.includes("recordDismissed(templateId)"),
    "the handler must record the dismissal"
  );
  assert.ok(
    chatLayout.includes("dismissedIds,"),
    "the dismissed set must go into the freshRank call"
  );
  assert.ok(
    chatLayout.includes(".filter((template) => !dismissedSet.has(template.id))"),
    "dismissed chips must be filtered out of the rendered set"
  );
});

test("template picker dismisses in both lists and sinks dismissed last", () => {
  const dismissButtons = templatePicker.match(
    /aria-label=\{`Not interested in/g
  );
  assert.ok(
    dismissButtons && dismissButtons.length >= 2,
    "both the static list and My templates must have a dismiss button"
  );
  const freshRankDismissed = templatePicker.match(/dismissedIds,/g);
  assert.ok(
    freshRankDismissed && freshRankDismissed.length >= 2,
    "the dismissed set must go into both freshRank calls"
  );
  assert.ok(
    templatePicker.includes("orderDismissedLast"),
    "dismissed templates must be partitioned to the bottom of their list"
  );
  assert.ok(
    templatePicker.includes("recordDismissed(templateId)"),
    "the picker dismiss handler must record the dismissal"
  );
});
