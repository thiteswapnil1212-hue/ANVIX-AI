import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  cleanInterestLabel,
  normalizeInterestLabels,
} from "../../lib/personalisation.ts";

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
const assistantPicker = readFileSync(
  new URL("../chat/AssistantPicker.tsx", import.meta.url),
  "utf8"
);
const profileGlue = readFileSync(
  new URL("../../lib/personalisation-profile.ts", import.meta.url),
  "utf8"
);
const inferRoute = readFileSync(
  new URL("../../app/api/personalisation/infer/route.ts", import.meta.url),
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
    panel.includes("useFocusTrap") && panel.includes("onEscape: handleClose"),
    "Esc must close the panel (shared focus trap, H-29)"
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

// P3 — model inference + migration (2026-12-03): inferred labels
// feed the same ranking, the panel shows them labelled as inferred,
// and Clear wipes the profile columns too (tolerantly).

test("P3: panel shows the model-inferred labels in their own labelled section", () => {
  assert.ok(
    panel.includes("readCachedInferredLabels()"),
    "the panel must read the inferred labels from the ranking cache"
  );
  assert.ok(
    panel.includes("Inferred from your chats"),
    "the inferred labels must be labelled as inferred, not mixed in silently"
  );
  assert.ok(
    panel.includes('aria-label="Model-inferred topics"'),
    "the inferred list must be labelled for assistive tech"
  );
  // F-P1-1: the render condition is the gated list (shown labels),
  // not the raw inferred list — the section still shows only when
  // there are labels to show.
  assert.ok(
    panel.includes("shownInferredLabels.length > 0"),
    "the inferred section must show only when there are inferred labels"
  );
});

test("P3: Clear wipes local + profile, and counts inferred labels as signals", () => {
  assert.ok(
    panel.includes("clearPersonalisationData(user.id, updateProfilePersonalisation)"),
    "Clear must wipe the profile columns through the targeted updater"
  );
  assert.ok(
    panel.includes("clearCachedInferredLabels()"),
    "Clear must also drop the cached inferred labels"
  );
  // F-P1-1: the render condition is now the gated list — the raw
  // cache is what keeps Clear enabled (hasSignals below), so pin
  // both: the section shows when there are shown labels, and
  // hasSignals still counts the raw cached labels.
  assert.ok(
    panel.includes("shownInferredLabels.length > 0"),
    "the inferred section must show when there are shown inferred labels"
  );
  assert.ok(
    panel.includes("cachedInferredLabels.length > 0"),
    "Clear must stay enabled while inferred labels exist"
  );
  assert.ok(
    panel.includes(
      'import { updateProfilePersonalisation } from "@/lib/supabase/cloud"'
    ),
    "the panel must import the targeted updater for the profile clear"
  );
});

test("P3: inferred labels lead ranking at every call site", () => {
  for (const [name, source] of [
    ["ChatLayout", chatLayout],
    ["TemplatePicker", templatePicker],
    ["AssistantPicker", assistantPicker],
  ] as const) {
    assert.ok(
      source.includes("mergeInferredLabels("),
      `${name} must merge inferred labels into the ranking`
    );
    assert.ok(
      source.includes("readCachedInferredLabels()"),
      `${name} must read the inferred labels from the cache`
    );
  }
  const pickerMerges = templatePicker.match(/mergeInferredLabels\(/g);
  assert.ok(
    pickerMerges && pickerMerges.length >= 2,
    "both template lists must merge inferred labels"
  );
  const assistantMerges = assistantPicker.match(/mergeInferredLabels\(/g);
  assert.ok(
    assistantMerges && assistantMerges.length >= 2,
    "both assistant lists must merge inferred labels"
  );
});

test("P3: ChatLayout loads the profile, triggers inference in the background, and syncs counts on hide", () => {
  assert.ok(
    chatLayout.includes("fetchProfile(userId)"),
    "chat load must read the profile row for inferred labels + counts"
  );
  assert.ok(
    chatLayout.includes(
      "seedSignalCounts(profile.personalisationCounts, { userId })"
    ),
    "durable counts must seed an empty local store, attributed to the signed-in user (A1 item 9 — the old unparameterised call is superseded)"
  );
  assert.ok(
    chatLayout.includes("shouldTriggerInference(inferredUpdatedAt, totalUserMessages)"),
    "the trigger must gate on staleness AND 5+ messages"
  );
  assert.ok(
    chatLayout.includes("triggerPersonalisationInference()"),
    "chat load must fire the background inference trigger"
  );
  assert.ok(
    chatLayout.includes('document.visibilityState === "hidden"'),
    "counts must sync on page-hide, never on a timer"
  );
  assert.ok(
    chatLayout.includes(
      "syncPersonalisationCounts(userId, updateProfilePersonalisation, {"
    ),
    "the counts sync must use the targeted profile updater"
  );
  assert.ok(
    chatLayout.includes("keepalive: true"),
    "the page-hide counts sync must go out keepalive (P2-5) so it can land after the tab closes"
  );
  assert.ok(
    !chatLayout.includes("/api/personalisation/infer"),
    "ChatLayout must never call the infer route directly — only the background trigger does"
  );
});

test("P3: infer route is authed, cheap-model only, and never in the send path", () => {
  assert.ok(
    inferRoute.includes("requireAuthedServerContext(request)"),
    "the route must use the same fail-closed auth gate as the chat route"
  );
  assert.ok(
    inferRoute.includes("CHAT_MODEL_ID"),
    "the route must reuse the existing cheap Fast-path model id, never hard-code one"
  );
  assert.ok(
    inferRoute.includes("model: CHAT_MODEL_ID"),
    "the model call must use the shared CHAT_MODEL_ID constant"
  );
  assert.ok(
    !inferRoute.includes('model: "gemini'),
    "no model id may be hard-coded in the model call"
  );
  assert.ok(
    inferRoute.includes("runPersonalisationInference("),
    "the route must run through the tested inference core"
  );
  assert.ok(
    profileGlue.includes('fetch("/api/personalisation/infer"'),
    "only the background trigger module may call the infer route"
  );
  assert.ok(
    !chatLayout.includes("handleSend") ||
      !chatLayout.match(/handleSend[\s\S]{0,2000}\/api\/personalisation\/infer/),
    "the send path must never call inference"
  );
});

// Q3 (G6) — the panel rendered the STORED inferred labels straight
// from the cache, bypassing the Q2-5 generic-word filter every
// ranking call site applies via `mergeInferredLabels`, so stale
// filler labels like "one" / "reply" (raw word tokens from the QA
// session) showed as topics until the next inference run healed
// them. The panel must run the cached labels through the SAME
// shared filter before rendering — never its own stopword list.

test("Q3 (G6): panel filters cached inferred labels through the shared Q2-5 filter before render", () => {
  assert.ok(
    panel.includes('from "@/lib/personalisation"'),
    "the panel must import from the shared personalisation module"
  );
  assert.ok(
    panel.includes("cleanInterestLabel"),
    "the panel must use the shared cleanInterestLabel filter"
  );
  assert.ok(
    panel.includes(
      "cachedInferredLabels.map((label) => cleanInterestLabel(label))"
    ),
    "every cached inferred label must pass through cleanInterestLabel before render"
  );
  assert.ok(
    panel.includes("normalizeInterestLabels("),
    "the filtered labels must be normalised/deduped like the ranking merge"
  );
  assert.ok(
    !panel.includes("STOPWORDS"),
    "the panel must not duplicate the stopword list — reuse the shared filter"
  );
  assert.ok(
    !panel.includes('"reply", "replies"'),
    "the panel must not carry its own copy of the generic-word list"
  );
});

test("Q3 (G6): cached filler labels drop out, real topics pass through (panel pipeline)", () => {
  // The panel's exact pipeline, applied to a stale QA-style cache.
  const renderLabels = (cached: string[]): string[] =>
    normalizeInterestLabels(cached.map((label) => cleanInterestLabel(label)));
  assert.deepEqual(
    renderLabels(["one", "reply", "cricket", "biryani"]),
    ["cricket", "biryani"],
    "bare filler words must not render; real topics must survive"
  );
  assert.deepEqual(
    renderLabels(["one cricket", "fast check"]),
    ["cricket", "fast"],
    "a mixed label keeps only its content words"
  );
  assert.deepEqual(
    renderLabels(["one", "reply"]),
    [],
    "an all-filler cache renders nothing — the panel shows the empty state, not filler chips"
  );
});
