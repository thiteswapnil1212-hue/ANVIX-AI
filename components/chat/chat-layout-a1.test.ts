import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A1 — personalisation leak-adjacent guards in ChatLayout
// (audit items 45, 46, 9).
//
// No jsdom in this suite, so — like the P0b/P3/P5/P6 and
// Personalise-panel tests — these pin the mechanism in source;
// the live check verifies the behaviour (two-account sequential
// sign-in: the second account must start with no labels, no
// foreign counts, and its own inference run).
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

test("inferredUpdatedAt starts null — it must not read the cache before the bind (A1 item 45)", () => {
  assert.ok(
    !chatLayout.includes(">(() => readCachedInferredUpdatedAt())"),
    "the useState initializer must not read the cache: it runs before setPersonalisationUserId binds"
  );
  assert.ok(
    chatLayout.includes("string | null\n  >(null)"),
    "the initializer must start null and sync from the bound cache in an effect"
  );
});

test("the cached run time is synced from the bound cache in an effect, and the mirror resets on unmount (A1 item 45)", () => {
  assert.ok(
    chatLayout.includes("setInferredUpdatedAt(readCachedInferredUpdatedAt())"),
    "an effect after the bind must sync the run time from the bound cache"
  );
  assert.ok(
    chatLayout.includes(
      "return () => {\n      setPersonalisationUserId(null);\n      setSignalStoreUserId(null);\n    };"
    ),
    "unmount must unbind the cache and the signal store so the module mirror cannot carry the previous user"
  );
});

test("sign-out and account switch clear the previous user's conversations and messages (A1 item 46)", () => {
  assert.ok(
    chatLayout.includes("setConversationList([]);"),
    "the user-change path must drop the previous user's conversation list"
  );
  assert.ok(
    chatLayout.includes("setMessagesById({});"),
    "the user-change path must drop the previous user's messages, so the inference-gate count never sums them for the next user"
  );
  assert.ok(
    chatLayout.includes("setActiveConversationId(null);"),
    "the user-change path must drop the previous user's active conversation"
  );
});

test("the counts seed is attributed to the signed-in user (A1 item 9)", () => {
  assert.ok(
    chatLayout.includes(
      "seedSignalCounts(profile.personalisationCounts, { userId })"
    ),
    "the seed call must pass the signed-in user id so the attribution gate can refuse a foreign row"
  );
});
