import test from "node:test";
import assert from "node:assert/strict";

import {
  GROQ_DECOMMISSIONED_MODEL_IDS,
  GROQ_DEEP_MODEL_CHAIN,
  groqMaxCompletionTokensForModel,
  groqReasoningEffortForThinking,
  isGroqConfigured,
  shouldTryGroqDeep,
} from "./config.ts";

test("Groq Deep chain is GPT-OSS 120B primary, GPT-OSS 20B secondary, Qwen 3.8 27B third", () => {
  // The R1-distill id died (Groq decommissioned it 2025-10-02; the
  // live 400 model_decommissioned proved it 2026-11-28). If this
  // chain ever changes again, update the copy + comments with it.
  // R10: Qwen drops to third — it is a Preview model ("evaluation
  // only, may be discontinued at short notice" on Groq's own
  // models page) and the only multimodal model in a text-only leg,
  // while the 20B is a production model (65,536 max completion
  // tokens, re-checked 2026-11-29).
  assert.deepEqual([...GROQ_DEEP_MODEL_CHAIN], [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b",
  ]);
});

test("no decommissioned Groq model id is in the Deep chain", () => {
  // Tripwire against stale community lists: every id Groq has shut
  // down (per Groq's own deprecations page) must stay out of the
  // chain. The list includes the R1-distill and every other
  // candidate the old search results suggested.
  for (const dead of GROQ_DECOMMISSIONED_MODEL_IDS) {
    assert.ok(
      !(GROQ_DEEP_MODEL_CHAIN as readonly string[]).includes(dead),
      `${dead} must not be in the Groq Deep chain`
    );
  }
  assert.ok(GROQ_DECOMMISSIONED_MODEL_IDS.length >= 5);
});

test("Groq completion budget is per-model: 65536 GPT-OSS, 16384 Qwen", () => {
  // Loop-verify-groq-fix (2026-11-28): Groq's default budget is
  // 1024 and reasoning tokens count against it, so hard questions
  // ended with no answer text. R10: the old shared 16,384 starved
  // the 120B (65,536 max), so each model gets its own maximum —
  // 65,536 for both GPT-OSS models, 16,384 for Qwen (its max on
  // Groq's models page, re-checked 2026-11-29). Every budget stays
  // above the 1024 default and at or below its model's max.
  for (const modelId of GROQ_DEEP_MODEL_CHAIN) {
    const budget = groqMaxCompletionTokensForModel(modelId);
    assert.ok(budget > 1024, `${modelId} budget ${budget} too low`);
  }
  assert.equal(
    groqMaxCompletionTokensForModel("openai/gpt-oss-120b"),
    65_536
  );
  assert.equal(
    groqMaxCompletionTokensForModel("openai/gpt-oss-20b"),
    65_536
  );
  assert.equal(
    groqMaxCompletionTokensForModel("qwen/qwen3.8-27b"),
    16_384
  );
});

test("thinking choice maps to Groq reasoning_effort", () => {
  // Verified against Groq's own reasoning docs: low/medium/high are
  // supported by GPT-OSS 120B and Qwen 3.8 27B alike. Off is `low`,
  // not `none` — Deep mode must always reason, just lightly.
  assert.equal(groqReasoningEffortForThinking("off"), "low");
  assert.equal(groqReasoningEffortForThinking("fast"), "medium");
  assert.equal(groqReasoningEffortForThinking("deep"), "high");
});

test("isGroqConfigured needs a non-blank key", () => {
  assert.equal(isGroqConfigured("gsk-abc"), true);
  assert.equal(isGroqConfigured("  "), false);
  assert.equal(isGroqConfigured(""), false);
  assert.equal(isGroqConfigured(undefined), false);
});

test("shouldTryGroqDeep needs Deep mode + a key + no attachments", () => {
  const base = { modeId: "deep", hasGroqKey: true, hasAttachments: false };
  assert.equal(shouldTryGroqDeep(base), true);
  assert.equal(shouldTryGroqDeep({ ...base, modeId: "smart" }), false);
  assert.equal(shouldTryGroqDeep({ ...base, modeId: "fast" }), false);
  assert.equal(shouldTryGroqDeep({ ...base, hasGroqKey: false }), false);
  // Text-only models: an attachment stays on the Gemini path.
  assert.equal(
    shouldTryGroqDeep({ ...base, hasAttachments: true }),
    false
  );
});
