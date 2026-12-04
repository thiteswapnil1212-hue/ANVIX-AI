import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CHAT_API_MODEL_IDS,
  CHAT_MODELS,
  DEFAULT_CHAT_MODEL_ID,
  getChatModel,
  resolveChatModels,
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

test("Groq Deep chain cards are Locked by default, Ready with the server flag (P2-22)", () => {
  // Static list: Locked (P4 option (b) default — a server without
  // the flag must not claim Ready). GET /api/models supplies the
  // flag; resolveChatModels applies it.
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
    "exactly Lite + 3.8 Flash are Ready without the flag"
  );

  // Flag off: identical to the static list.
  assert.deepEqual(
    resolveChatModels(false),
    CHAT_MODELS,
    "flag off must leave every card as listed"
  );

  // Flag on: the three Groq cards unlock with their chain id, and
  // nothing else changes.
  const flagged = resolveChatModels(true);
  for (const id of GROQ_DEEP_MODEL_CHAIN) {
    const model = flagged.find((entry) => entry.id === id);
    assert.ok(model, `the ${id} card must exist with the flag`);
    assert.equal(model?.locked, false);
    assert.equal(model?.apiModelId, id);
  }
  assert.deepEqual(
    flagged
      .filter((model) => !model.locked && model.apiModelId !== null)
      .map((model) => model.id)
      .sort(),
    [
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
      ...GROQ_DEEP_MODEL_CHAIN,
    ].sort(),
    "flag on: Lite + 3.8 Flash + the Groq chain are Ready"
  );
  // Groq ids never enter the /api/generate allow-list (Gemini only).
  for (const id of GROQ_DEEP_MODEL_CHAIN) {
    assert.ok(
      !CHAT_API_MODEL_IDS.has(id),
      `Groq id ${id} must not be API-enabled`
    );
  }
});

test("Model Guide fetches the Groq flag and shows a dynamic ready count (P2-22)", () => {
  // No component harness in this suite (P3 precedent: source pins in
  // lib/supabase/cloud.test.ts). The live check is the real proof.
  const guide = readFileSync(
    new URL("../components/chat/ModelGuide.tsx", import.meta.url),
    "utf8"
  );
  // JSX wraps the subtitle across lines; flatten whitespace so the
  // pin survives re-wrapping.
  const flatGuide = guide.replace(/\s+/g, " ");
  assert.ok(
    guide.includes('fetch("/api/models")'),
    "Guide must fetch the Groq-configured flag from /api/models"
  );
  assert.ok(
    guide.includes("resolveChatModels(groqConfigured)"),
    "Guide must resolve its list through the flag"
  );
  // The count is dynamic now: with the flag on, 5 are Ready, so a
  // hardcoded "2 ready" would lie. The pill already used
  // availableCount; the subtitle must too.
  assert.ok(
    flatGuide.includes(
      "{availableCount} ready — nothing is directly selectable"
    ),
    "header must state the live ready count, not a hardcoded 2"
  );
  assert.ok(
    !flatGuide.includes("2 ready — nothing is directly selectable"),
    "old hardcoded '2 ready' header must be gone"
  );
});

test("Model Guide header no longer claims 'N configured'", () => {
  // No component harness in this suite (P3 precedent: source pins in
  // lib/supabase/cloud.test.ts). The live check is the real proof.
  const guide = readFileSync(
    new URL("../components/chat/ModelGuide.tsx", import.meta.url),
    "utf8"
  );
  // P1-8: 2 models are Ready by default (Lite + 3.8 Flash, pinned
  // above) and nothing is directly selectable — cards are plain
  // <article>s, chat has no model picker. The count itself is
  // dynamic now (P2-22: 5 when the Groq flag is on), so pin the
  // dynamic form, not a hardcoded number.
  assert.ok(
    guide
      .replace(/\s+/g, " ")
      .includes("{availableCount} ready — nothing is directly selectable"),
    "header must state the live ready count and nothing directly selectable"
  );
  assert.ok(
    !guide.includes("1 directly selectable"),
    "old '1 directly selectable' header must be gone"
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

test("Model Guide Groq chain order matches GROQ_DEEP_MODEL_CHAIN (P1-7)", () => {
  // R10 order: 120B -> 20B -> Qwen. The P4 copy was written when the
  // chain was 120B -> Qwen -> 20B and was never updated. Pin the prose
  // in every description that states the order, plus the absences, so
  // a future reorder fails loudly here instead of shipping stale copy.
  // No component harness in this suite; the live check is the real proof.
  const guide = readFileSync(
    new URL("../components/chat/ModelGuide.tsx", import.meta.url),
    "utf8"
  );
  assert.ok(
    guide.includes("GPT-OSS 20B second, Qwen 3.8 27B third"),
    "Flash-Lite description must list 20B second, Qwen third"
  );
  assert.ok(
    guide.includes("(GPT-OSS 120B, then GPT-OSS 20B, then Qwen 3.8 27B)"),
    "3.8 Flash description must list 120B, then 20B, then Qwen"
  );
  assert.ok(
    guide.includes(
      "then GPT-OSS 20B, then Qwen 3.8 27B, before falling back"
    ),
    "120B card must list itself first, then 20B, then Qwen"
  );
  assert.ok(
    guide.includes(
      "Third in Deep's Groq reasoning chain, after GPT-OSS 120B and GPT-OSS 20B"
    ),
    "Qwen card must say Third, after 120B and 20B"
  );
  assert.ok(
    guide.includes(
      "Second in Deep's Groq reasoning chain, after GPT-OSS 120B and before Qwen 3.8 27B"
    ),
    "20B card must say Second, after 120B and before Qwen"
  );
  assert.ok(
    !guide.includes("Qwen 3.8 27B second"),
    "no description may still list Qwen second"
  );
  assert.ok(
    !guide.includes("then Qwen 3.8 27B, then GPT-OSS 20B"),
    "no description may still list Qwen before 20B"
  );
  // The prose order must agree with the chain constant itself.
  assert.deepEqual(
    [...GROQ_DEEP_MODEL_CHAIN],
    ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
    "chain constant must stay 120B -> 20B -> Qwen"
  );
});

test("Locked cards carry verified provider ids or family keys, never fabricated ids (P2-24)", () => {
  // Verified 2026-12-04 against the providers' own model lists:
  // OpenAI (developers.openai.com/api/docs/models/all) lists
  // `gpt-4.1`, `gpt-4o` and `o3` as real API model ids (all three
  // now Deprecated there, but genuine) — they stay. The other
  // seven had no verifiable provider id and were dropped to
  // family keys: Anthropic's ids are versioned
  // (claude-opus-5-5 / claude-sonnet-5-5 / claude-haiku-5-5),
  // DeepSeek retired deepseek-chat / deepseek-reasoner on
  // 2026-07-24, and xAI's ids are versioned (grok-4.7, grok-4.3,
  // grok-4.1-fast, ...) — no bare `grok` / `grok-fast` exists.
  const verifiedLockedIds = ["gpt-4.1", "gpt-4o", "o3"];
  for (const id of verifiedLockedIds) {
    const model = getChatModel(id);
    assert.ok(model, `verified locked id ${id} must exist`);
    assert.equal(model?.locked, true);
    assert.equal(model?.apiModelId, null);
  }

  const familyIds = [
    "claude-opus-family",
    "claude-sonnet-family",
    "claude-haiku-family",
    "deepseek-chat-family",
    "deepseek-reasoner-family",
    "grok-family",
    "grok-fast-family",
  ];
  for (const id of familyIds) {
    const model = getChatModel(id);
    assert.ok(model, `family card ${id} must exist`);
    assert.equal(model?.locked, true);
    assert.equal(
      model?.apiModelId,
      null,
      "a family key must never be an API model id"
    );
  }

  // The dropped bare ids must not resolve to any card.
  for (const id of [
    "claude-opus",
    "claude-sonnet",
    "claude-haiku",
    "deepseek-chat",
    "deepseek-reasoner",
    "grok",
    "grok-fast",
  ]) {
    assert.equal(
      getChatModel(id),
      undefined,
      `bare id ${id} is not a provider model id and must be gone`
    );
  }

  // Every locked card is either a verified provider id or a
  // family key — the invariant a future card must keep.
  for (const model of CHAT_MODELS.filter((entry) => entry.locked)) {
    assert.ok(
      verifiedLockedIds.includes(model.id) ||
        model.id.endsWith("-family") ||
        GROQ_DEEP_MODEL_CHAIN.includes(
          model.id as (typeof GROQ_DEEP_MODEL_CHAIN)[number]
        ),
      `locked card ${model.id} must be a verified id, a family key, or a Groq chain id`
    );
    assert.equal(model.apiModelId, null);
  }

  // The Guide's descriptions must still exist for every card id —
  // renaming an id without its MODEL_INFO key would render the
  // "Details have not been added yet" fallback. (Some keys are
  // bare identifiers, e.g. `o3:`, others quoted.)
  const guide = readFileSync(
    new URL("../components/chat/ModelGuide.tsx", import.meta.url),
    "utf8"
  );
  for (const model of CHAT_MODELS) {
    assert.ok(
      guide.includes(`"${model.id}":`) ||
        guide.includes(`${model.id}:`),
      `ModelGuide MODEL_INFO must have an entry for ${model.id}`
    );
  }
});
