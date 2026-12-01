import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CHAT_API_MODEL_IDS,
  CHAT_MODELS,
  DEFAULT_CHAT_MODEL_ID,
  getChatModel,
} from "./chat-models.ts";
import { GROQ_DEEP_MODEL_CHAIN } from "./groq/config.ts";

test("default and supported chat models use a real Gemini API id", () => {
  const defaultModel = getChatModel(DEFAULT_CHAT_MODEL_ID);
  assert.ok(defaultModel, "default model must exist");
  assert.equal(defaultModel?.locked, false);
  // Wave 1 migration (2026-11-21): gemini-2.5-flash shut down 1 Dec 2026.
  assert.equal(defaultModel?.apiModelId, "gemini-3.5-flash-lite");

  const supportedModels = CHAT_MODELS.filter((model) =>
    CHAT_API_MODEL_IDS.has(model.id)
  );

  assert.ok(supportedModels.length > 0, "at least one model is allowed");
  assert.ok(
    supportedModels.every((model) => model.provider === "Google Gemini"),
    "only Google Gemini models are API-enabled"
  );
  assert.ok(
    !CHAT_API_MODEL_IDS.has("gemini-2.5-flash"),
    "the retired Gemini 2.5 Flash model must not be treated as valid"
  );
  assert.ok(
    !CHAT_API_MODEL_IDS.has("gemini-3.7-flash"),
    "an unlisted model id must not be treated as valid"
  );
  // P4: Gemini 3.8 Flash IS the Smart/Deep primary, so its card is
  // Ready and /api/generate accepts it as a requested model (it
  // already fell back to it via BUILD_MODEL_CHAIN). The CHAT route
  // still rejects it as a legacy client-supplied model id — that is
  // resolveLegacyChatModel's job, pinned in chat-modes.test.ts.
  assert.ok(
    CHAT_API_MODEL_IDS.has("gemini-3.8-flash"),
    "Gemini 3.8 Flash is the Smart/Deep primary, so it is API-enabled"
  );
});

test("Gemini 3.8 Flash card is present and Ready", () => {
  const model = getChatModel("gemini-3.8-flash");
  assert.ok(model, "the 3.8 Flash card must exist");
  assert.equal(model?.name, "Gemini 3.8 Flash");
  assert.equal(model?.provider, "Google Gemini");
  assert.equal(model?.locked, false);
  assert.equal(model?.apiModelId, "gemini-3.8-flash");
});

test("Groq Deep chain cards are present and Locked (P4 option (b))", () => {
  // Ready only when a Groq key is configured server-side, which the
  // client cannot know without a server flag — so the cards stay
  // Locked with the note in their descriptions.
  assert.ok(GROQ_DEEP_MODEL_CHAIN.length > 0, "the chain must exist");
  for (const id of GROQ_DEEP_MODEL_CHAIN) {
    const model = getChatModel(id);
    assert.ok(model, `the ${id} card must exist`);
    assert.equal(model?.provider, "Groq");
    assert.equal(model?.locked, true);
    assert.equal(model?.apiModelId, null);
  }
  const ready = CHAT_MODELS.filter(
    (model) => !model.locked && model.apiModelId !== null
  );
  assert.deepEqual(
    ready.map((model) => model.id).sort(),
    ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
    "exactly Lite + 3.8 Flash are Ready"
  );
});

test("Model Guide header no longer claims 'N configured'", () => {
  // No component harness in this suite (P3 precedent: source pins in
  // lib/supabase/cloud.test.ts). The live check is the real proof.
  const guide = readFileSync(
    new URL("../components/chat/ModelGuide.tsx", import.meta.url),
    "utf8"
  );
  assert.ok(
    guide.includes("1 directly selectable — modes route to 3.8 Flash"),
    "header must state the truth about selectability"
  );
  assert.ok(
    guide.includes("Models aren&apos;t selectable in chat"),
    "header/footer must say modes choose the route"
  );
  assert.ok(
    !guide.includes("} configured · {"),
    "old 'N configured' counts line must be gone"
  );
});
