import test from "node:test";
import assert from "node:assert/strict";

import {
  appendVariantAnswer,
  defaultResendOptions,
  isRegenerateAllowed,
  MAX_REGENERATES_PER_CONVERSATION,
  seedVariantsForRegenerate,
  switchVariant,
} from "./message-variants.ts";

test("seedVariantsForRegenerate keeps a never-regenerated answer as [content]", () => {
  assert.deepEqual(seedVariantsForRegenerate({ content: "first" }), [
    "first",
  ]);
});

test("seedVariantsForRegenerate keeps an already-varianted list whole", () => {
  assert.deepEqual(
    seedVariantsForRegenerate({
      content: "second",
      variants: ["first", "second"],
    }),
    ["first", "second"]
  );
});

test("appendVariantAnswer appends and points the active index at the new answer", () => {
  const result = appendVariantAnswer(["first"], "second");
  assert.deepEqual(result.variants, ["first", "second"]);
  assert.equal(result.activeVariantIndex, 1);
});

test("switchVariant swaps content and index; out-of-range is a no-op", () => {
  const message = {
    content: "second",
    variants: ["first", "second"],
    activeVariantIndex: 1,
  };
  const switched = switchVariant(message, 0);
  assert.equal(switched.content, "first");
  assert.equal(switched.activeVariantIndex, 0);
  // The list itself is unchanged — indices stay stable.
  assert.deepEqual(switched.variants, ["first", "second"]);
  // Switching back restores the newer answer.
  assert.equal(switchVariant(switched, 1).content, "second");
  // Out of range returns the same reference.
  assert.equal(switchVariant(message, 2), message);
  assert.equal(switchVariant(message, -1), message);
});

test("switchVariant on a message without variants is a no-op", () => {
  const message = { content: "only" };
  assert.equal(switchVariant(message, 0), message);
});

test("isRegenerateAllowed caps at 5 per conversation per session", () => {
  assert.equal(MAX_REGENERATES_PER_CONVERSATION, 5);
  assert.equal(isRegenerateAllowed(0), true);
  assert.equal(isRegenerateAllowed(4), true);
  assert.equal(isRegenerateAllowed(5), false);
});

test("defaultResendOptions is the smart/fast default with no extras", () => {
  assert.deepEqual(defaultResendOptions(), {
    mode: "smart",
    thinking: "fast",
    web: false,
    research: false,
    attachments: [],
    assistantId: null,
    assistant: null,
  });
});
