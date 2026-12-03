import test from "node:test";
import assert from "node:assert/strict";

import {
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
  assert.equal(chips[0].label, "Continue: Best time to water plants");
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
