import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P4 dynamic suggestion chips (2026-12-03): follow-ups on the
// user's OWN recent topics, rendered alongside the static top 6.
//
// No jsdom in this suite, so — like the P2/P3 panel tests — these
// pin the mechanism in source; the live check verifies the
// behaviour (a recent chat yields a "Continue: …" chip; tapping it
// fills the composer; × sinks it; cold start shows none).
const chatLayout = readFileSync(
  new URL("../chat/ChatLayout.tsx", import.meta.url),
  "utf8"
);
const dynamicLib = readFileSync(
  new URL("../../lib/personalisation-dynamic.ts", import.meta.url),
  "utf8"
);

test("ChatLayout builds dynamic chips from already-loaded recent chats + labels", () => {
  assert.ok(
    chatLayout.includes("buildDynamicChips"),
    "the empty state must build dynamic chips"
  );
  assert.ok(
    chatLayout.includes(
      "...recentChatTopics(\n          [...conversationList, ...chipTopicMetas],\n          conversationList.length + chipTopicMetas.length\n        ),"
    ),
    "recent topics must come from ALL conversations — P2-6 widened the window past the first page, and A2 item 31 pages the rest into chip-only metas, still from loaded lists, no new fetch in the chip build"
  );
  assert.ok(
    chatLayout.includes("mergeInferredLabels("),
    "inferred labels must feed the dynamic chips as the exploration pool"
  );
  assert.ok(
    chatLayout.includes("staticTexts: rankedHomeTemplates.map("),
    "dynamic chips must dedupe against the static chips in the same render"
  );
});

test("dynamic chips render alongside the static top 6, with a caption, never as filler", () => {
  assert.ok(
    chatLayout.includes("Based on your recent chats"),
    "the dynamic section must carry its subtle caption"
  );
  assert.ok(
    chatLayout.includes("dynamicChips.length > 0"),
    "cold start must render zero dynamic chips — the block gates on non-empty"
  );
  assert.ok(
    chatLayout.includes("dynamicChips.map((chip)"),
    "the dynamic chips must render in the empty state"
  );
});

test("tapping a dynamic chip fills the composer like a static chip — never sends unedited", () => {
  assert.ok(
    chatLayout.includes("handleUseDynamicChip"),
    "dynamic chips need their own tap handler"
  );
  assert.ok(
    chatLayout.includes("recordTemplateTap(chip.id)"),
    "the tap must reuse recordTemplateTap semantics (stable namespaced id)"
  );
  assert.ok(
    chatLayout.includes("text: chip.prompt,"),
    "the tap must seed the composer with the follow-up prompt, like a static chip"
  );
  assert.ok(
    !chatLayout.includes("handleSend(chip.prompt, defaultResendOptions())"),
    "the tap must NOT send the follow-up unedited down the send path"
  );
});

test("dismiss and rotation cover dynamic chips the same way as static ones", () => {
  assert.ok(
    chatLayout.includes("handleDismissTemplate(chip.id)"),
    "the P2 × affordance must work on dynamic chips too"
  );
  assert.ok(
    chatLayout.includes("...dynamicChips.map((chip) => chip.id)"),
    "rotation memory must record the dynamic ids shown, not only the static ones"
  );
  assert.ok(
    chatLayout.includes("lastShownIds: store.lastShownIds"),
    "the dynamic build must reuse the lastShownIds rotation memory"
  );
});

test("P4 adds no model call, no new route, no new fetch", () => {
  assert.ok(
    !dynamicLib.includes("fetch("),
    "the dynamic builder must be deterministic from labels + topics already on hand"
  );
  assert.ok(
    !dynamicLib.includes("embeddings"),
    "no embeddings in P4"
  );
  const inferCalls = (chatLayout.match(/triggerPersonalisationInference/g) ?? []).length;
  assert.ok(
    inferCalls <= 2,
    `P4 must not add inference triggers (found ${inferCalls} mentions, P3's own)`
  );
});

test("no profession list or profession examples in the dynamic builder", () => {
  for (const word of ["engineer", "student", "business", "tailor", "farmer"]) {
    assert.ok(
      !dynamicLib.toLowerCase().includes(word),
      `the dynamic builder must never name a profession (${word})`
    );
  }
  assert.ok(
    dynamicLib.includes("profession examples anywhere"),
    "the hard rule must be stated in the module header"
  );
});
