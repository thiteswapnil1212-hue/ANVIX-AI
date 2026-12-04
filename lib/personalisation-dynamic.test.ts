import test from "node:test";
import assert from "node:assert/strict";

import {
  DYNAMIC_CHIP_LABEL_MAX_CHARS,
  DYNAMIC_CHIP_LABEL_MAX_WORDS,
  MAX_DYNAMIC_CHIPS,
  buildDynamicChips,
  dynamicChipId,
  dynamicChipLabel,
  dynamicChipPrompt,
  recentChatTopics,
  type DynamicTopic,
} from "./personalisation-dynamic.ts";

// P4 dynamic suggestion chips (2026-12-03): chips built from the
// user's OWN recent topics + inferred labels — no fixed library,
// no profession list. Fixtures use everyday non-profession topics
// (gardening, cricket, recipes) on purpose — the machinery must
// work for ANY topic.

function recent(phrase: string, lastAt = 1_800_000_000_000): DynamicTopic {
  return { phrase, source: "recent-chat", lastAt };
}

function inferred(phrase: string, lastAt = 0): DynamicTopic {
  return { phrase, source: "inferred-label", lastAt };
}

test("dynamic chips derive from recent-chat titles, in the user's own words", () => {
  const chips = buildDynamicChips({
    topics: [recent("Best time to water plants"), recent("Cricket batting tips")],
    staticTexts: [],
  });
  assert.equal(chips.length, 2);
  // F4: the label drops the stopword ("to") — it is a shortened
  // label, not the full title — while the prompt keeps the title.
  assert.equal(chips[0].label, "Continue: Best time water plants");
  assert.ok(chips[0].prompt.includes("Best time to water plants"));
  assert.equal(chips[0].source, "recent-chat");
  assert.equal(chips[1].label, "Continue: Cricket batting tips");
  assert.ok(chips[0].id.startsWith("dynamic:"));
  // No fixed library involved: nothing appears that was not in the inputs.
  assert.ok(!chips.some((chip) => chip.label.includes("Explain")));
});

test("dynamic chips derive from inferred labels when there are no recent chats", () => {
  const chips = buildDynamicChips({
    topics: [inferred("gardening"), inferred("recipes")],
    staticTexts: [],
  });
  assert.equal(chips.length, 2);
  assert.equal(chips[0].label, "More on gardening");
  assert.equal(chips[0].prompt, "Help me go deeper on gardening — what should I know or do next?");
  assert.equal(chips[0].source, "inferred-label");
  assert.equal(chips[1].label, "More on recipes");
});

test("dynamic chip ids are stable and namespaced, so one tap-counting system suffices", () => {
  assert.equal(dynamicChipId("Cricket batting tips"), "dynamic:cricket-batting-tips");
  assert.equal(dynamicChipId("Cricket batting tips"), dynamicChipId("cricket batting tips"));
  assert.equal(dynamicChipId("  "), "");
  assert.ok(!dynamicChipId("gardening").startsWith("dynamic:dynamic:"));
});

test("at most two dynamic chips per render, however many topics exist", () => {
  const chips = buildDynamicChips({
    topics: [
      recent("Gardening in pots"),
      recent("Cricket batting tips"),
      recent("Biryani recipes"),
      recent("Watering succulents"),
      inferred("gardening"),
      inferred("cricket"),
    ],
    staticTexts: [],
  });
  assert.ok(chips.length <= MAX_DYNAMIC_CHIPS);
  assert.equal(chips.length, 2);
});

test("a topic already shown by a static chip is never repeated as a dynamic chip", () => {
  const chips = buildDynamicChips({
    topics: [recent("Cricket batting tips"), recent("Gardening in pots")],
    staticTexts: ["Cricket batting Practice your cricket batting with drills"],
  });
  assert.equal(chips.length, 1);
  assert.equal(chips[0].topic, "Gardening in pots");
});

test("a single stray shared word does not dedupe a genuinely different topic", () => {
  const chips = buildDynamicChips({
    topics: [recent("Best time to water plants")],
    // Shares only "time" with the title — below the dedupe threshold.
    staticTexts: ["Explain a topic Pick a topic and get a clear explanation in no time"],
  });
  assert.equal(chips.length, 1);
  assert.equal(chips[0].topic, "Best time to water plants");
});

test("two topics about the same thing yield one dynamic chip, not two", () => {
  const chips = buildDynamicChips({
    topics: [recent("Watering succulents"), inferred("succulents")],
    staticTexts: [],
  });
  assert.equal(chips.length, 1);
  assert.equal(chips[0].source, "recent-chat");
});

test("cold start yields zero dynamic chips — no filler, no fake content", () => {
  assert.deepEqual(buildDynamicChips({ topics: [], staticTexts: [] }), []);
  assert.deepEqual(
    buildDynamicChips({ topics: [recent("   ")], staticTexts: [] }),
    []
  );
});

test("a dismissed dynamic chip sinks and does not resurface", () => {
  const chips = buildDynamicChips({
    topics: [recent("Cricket batting tips"), recent("Gardening in pots")],
    staticTexts: [],
    dismissedIds: ["dynamic:cricket-batting-tips"],
  });
  assert.equal(chips.length, 1);
  assert.equal(chips[0].topic, "Gardening in pots");
  // Even as the only topic, a dismissed chip stays down.
  assert.deepEqual(
    buildDynamicChips({
      topics: [recent("Cricket batting tips")],
      staticTexts: [],
      dismissedIds: ["dynamic:cricket-batting-tips"],
    }),
    []
  );
});

test("rotation does not repeat the exact same dynamic set twice in a row", () => {
  const topics = [
    recent("Gardening in pots"),
    recent("Cricket batting tips"),
    recent("Biryani recipes"),
    recent("Watering succulents"),
  ];
  const first = buildDynamicChips({ topics, staticTexts: [] });
  assert.deepEqual(
    first.map((chip) => chip.id),
    ["dynamic:gardening-in-pots", "dynamic:cricket-batting-tips"]
  );
  const second = buildDynamicChips({
    topics,
    staticTexts: [],
    lastShownIds: first.map((chip) => chip.id),
  });
  assert.deepEqual(
    second.map((chip) => chip.id),
    ["dynamic:biryani-recipes", "dynamic:watering-succulents"]
  );
});

test("rotation falls back to last-render chips when the user has few topics", () => {
  const topics = [recent("Gardening in pots"), recent("Cricket batting tips")];
  const second = buildDynamicChips({
    topics,
    staticTexts: [],
    lastShownIds: ["dynamic:gardening-in-pots", "dynamic:cricket-batting-tips"],
  });
  // Nothing fresh to rotate to — the same two show, honestly, rather than none.
  assert.equal(second.length, 2);
});

test("recentChatTopics takes the newest titled conversations, skipping placeholders", () => {
  const topics = recentChatTopics([
    { title: "New chat", updatedAt: "2026-12-03T10:00:00.000Z" },
    { title: "  ", updatedAt: "2026-12-03T11:00:00.000Z" },
    { title: "Biryani recipes", updatedAt: "2026-12-03T09:00:00.000Z" },
    { title: "Cricket batting tips", updatedAt: "2026-12-03T12:00:00.000Z" },
  ]);
  assert.deepEqual(
    topics.map((topic) => topic.phrase),
    ["Cricket batting tips", "Biryani recipes"]
  );
  assert.ok(topics.every((topic) => topic.source === "recent-chat"));
  assert.equal(topics[0].lastAt, Date.parse("2026-12-03T12:00:00.000Z"));
});

test("recentChatTopics caps at five conversations", () => {
  const conversations = Array.from({ length: 8 }, (_, i) => ({
    title: `Gardening note ${i}`,
    updatedAt: `2026-12-03T0${i}:00:00.000Z`,
  }));
  assert.equal(recentChatTopics(conversations).length, 5);
});

test("labels and prompts never need a profession example to make sense", () => {
  // Every fixture above is an everyday topic; the builder adds no
  // category of its own — the label is the user's phrase, verbatim.
  for (const phrase of ["gardening", "cricket", "recipes"]) {
    const topic = inferred(phrase);
    assert.equal(dynamicChipLabel(topic), `More on ${phrase}`);
    assert.ok(dynamicChipPrompt(topic).includes(phrase));
  }
});

// F4 — shortened dynamic chip labels (2026-12-03): a long title
// used to render as the full "Continue: <title>" label and clip
// at the screen edge. The label now keeps at most 4 content
// words / 36 chars, whole words only; ONLY the label shortens —
// the prompt sent on tap still carries the FULL phrase.

test("a long title shortens to content words, prompt keeps the full phrase", () => {
  const phrase = "ghar me tulsi ka paudha kaise lagaye, simple steps me batao";
  const chips = buildDynamicChips({
    topics: [recent(phrase)],
    staticTexts: [],
  });
  assert.equal(chips.length, 1);
  // Was the live 69-char clipped label; now 34 chars, readable.
  // Stacking note (F4+F5): F5's Hindi-verb stopwords drop "lagaye",
  // so the label is "… paudha simple" on the combined tree — better,
  // not worse: the verb is gone from the label too.
  assert.equal(chips[0].label, "Continue: ghar tulsi paudha simple");
  assert.ok(chips[0].label.length <= DYNAMIC_CHIP_LABEL_MAX_CHARS);
  assert.ok(!chips[0].label.includes("…"));
  assert.ok(chips[0].prompt.includes(phrase));
  assert.equal(
    chips[0].prompt,
    `We were talking about "${phrase}". Help me take it further — what's the next step?`
  );
});

test("a short title is shown in full — shortening only kicks in when needed", () => {
  assert.equal(
    dynamicChipLabel(recent("Cricket batting tips")),
    "Continue: Cricket batting tips"
  );
  assert.equal(
    dynamicChipLabel(inferred("gardening")),
    "More on gardening"
  );
});

test("the label keeps at most four content words", () => {
  const label = dynamicChipLabel(
    recent("Grow tulsi mint coriander curry leaves daily")
  );
  assert.equal(label, "Continue: Grow tulsi mint coriander");
  assert.equal(
    label.replace("Continue: ", "").split(" ").length,
    DYNAMIC_CHIP_LABEL_MAX_WORDS
  );
  assert.ok(!label.includes("curry"));
});

test("the label trims whole words to fit — never a mid-word cut", () => {
  const phrase = "Complete guide to quantum computing basics";
  const label = dynamicChipLabel(recent(phrase));
  assert.equal(label, "Continue: Complete guide quantum");
  assert.ok(label.length <= DYNAMIC_CHIP_LABEL_MAX_CHARS);
  assert.ok(!label.includes("…"));
  // "computing" is dropped whole, not cut to "comput…".
  assert.ok(!label.includes("comput"));
  assert.ok(dynamicChipPrompt(recent(phrase)).includes(phrase));
});

test("a phrase of only stopwords yields no chip — never the raw phrase as a label (P1-6)", () => {
  // Was the "More on lagaye" fallback: the raw phrase echoed as a
  // chip label. Now there is no label and no chip at all.
  assert.equal(dynamicChipLabel(recent("how are you")), "");
  assert.equal(dynamicChipLabel(inferred("lagaye")), "");
  assert.deepEqual(
    buildDynamicChips({
      topics: [inferred("lagaye"), recent("how are you")],
      staticTexts: [],
    }),
    []
  );
  // A bare-verb label next to a real one: the verb topic is skipped,
  // the real topic still renders.
  const chips = buildDynamicChips({
    topics: [inferred("lagaye"), inferred("gardening")],
    staticTexts: [],
  });
  assert.equal(chips.length, 1);
  assert.equal(chips[0].label, "More on gardening");
});

test("the shortened label keeps the user's own spelling and casing", () => {
  // "dukaan"/"colour" are folded for filtering but shown as typed.
  assert.equal(
    dynamicChipLabel(recent("My dukaan needs a new colour scheme")),
    "Continue: dukaan needs new colour"
  );
});
