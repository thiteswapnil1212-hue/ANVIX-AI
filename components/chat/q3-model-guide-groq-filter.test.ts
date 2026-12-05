import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { CHAT_MODELS, resolveChatModels } from "../../lib/chat-models.ts";
import { GROQ_DEEP_MODEL_CHAIN } from "../../lib/groq/config.ts";

// Q3-G1 — Model Guide provider filter omitted Groq (2026-12-05 QA):
// the filter listed All/Google/OpenAI/Anthropic/DeepSeek/xAI while
// the library already carried 3 Groq cards (GPT-OSS 120B, GPT-OSS
// 20B, Qwen 3.8 27B), Ready when a Groq key is configured. There was
// no way to isolate them.
//
// No component harness in this suite (P3 precedent: source pins in
// lib/supabase/cloud.test.ts). The filter itself is pinned here in
// two halves that together prove the behaviour: (1) the PROVIDERS
// list the buttons render from contains Groq, and both filter UIs
// iterate it; (2) the guide's own getProvider maps a Groq card to
// the "Groq" label (not to OpenAI via "gpt" or xAI via "grok"), so
// selecting Groq over the real model list yields exactly the 3
// Groq models. The live check is the real proof.
const guide = readFileSync(
  new URL("./ModelGuide.tsx", import.meta.url),
  "utf8"
);

function providersList(): string[] {
  const match = guide.match(/const PROVIDERS = \[([\s\S]*?)\];/);
  assert.ok(match, "ModelGuide must define a PROVIDERS list");
  const names = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(names.length > 0, "PROVIDERS must not be empty");
  return names;
}

// The guide's own provider classifier, extracted and executed —
// a pure function with no imports, so this runs the real code,
// not a copy of it. (Same extraction trick as provider-mark.test.ts.)
function guideGetProvider(): (provider: string) => string {
  const start = guide.indexOf("function getProvider(");
  assert.ok(start !== -1, "ModelGuide must define getProvider");
  const end = guide.indexOf("\nfunction ", start + 1);
  assert.ok(end !== -1, "getProvider must be followed by another function");
  const source = guide
    .slice(start, end)
    .replace("function getProvider(provider: string)", "function getProvider(provider)");
  const factory = new Function(`${source}; return getProvider;`) as () => (
    provider: string
  ) => string;
  return factory();
}

const getProvider = guideGetProvider();

test("Q3-G1: the provider filter lists Groq", () => {
  const providers = providersList();
  assert.deepEqual(
    providers,
    ["All", "Google", "Groq", "OpenAI", "Anthropic", "DeepSeek", "xAI"],
    "filter must list Groq, right after Google (the other live provider)"
  );
  assert.equal(
    providers.filter((name) => name === "Groq").length,
    1,
    "Groq must appear exactly once — no duplicate filter entry"
  );
});

test("Q3-G1: both filter UIs render from the PROVIDERS list", () => {
  // Sidebar list + mobile pills both iterate PROVIDERS — adding
  // Groq to the list alone is what puts the button in both places.
  const renders = guide.match(/PROVIDERS\.map\(/g) ?? [];
  assert.equal(
    renders.length,
    2,
    "sidebar and mobile filters must both iterate PROVIDERS"
  );
});

test("Q3-G1: the guide maps Groq cards to the Groq label, not OpenAI/xAI", () => {
  // The traps: "groq" must not fall into the "gpt" branch (OpenAI)
  // or the "grok" branch (xAI) — either would hide the cards under
  // the wrong filter.
  assert.equal(getProvider("Groq"), "Groq");
  assert.notEqual(getProvider("Groq"), "OpenAI");
  assert.notEqual(getProvider("Groq"), "xAI");
  // The other labels are unchanged by the fix.
  assert.equal(getProvider("Google Gemini"), "Google");
  assert.equal(getProvider("OpenAI"), "OpenAI");
  assert.equal(getProvider("Anthropic Claude"), "Anthropic");
  assert.equal(getProvider("DeepSeek"), "DeepSeek");
  assert.equal(getProvider("xAI"), "xAI");
});

test("Q3-G1: selecting Groq yields exactly the 3 Groq models", () => {
  // The guide's own filter predicate, run over the real model list:
  // provider === selectedProvider with selectedProvider "Groq".
  const groqIds = [...GROQ_DEEP_MODEL_CHAIN].sort();
  const groqNames = ["GPT-OSS 120B", "GPT-OSS 20B", "Qwen 3.8 27B"].sort();

  for (const groqConfigured of [false, true]) {
    const selected = resolveChatModels(groqConfigured).filter(
      (model) => getProvider(model.provider) === "Groq"
    );
    assert.deepEqual(
      selected.map((model) => model.id).sort(),
      groqIds,
      `Groq filter (flag ${groqConfigured ? "on" : "off"}) must yield exactly the 3 Groq chain ids`
    );
    assert.deepEqual(
      selected.map((model) => model.name).sort(),
      groqNames,
      `Groq filter (flag ${groqConfigured ? "on" : "off"}) must yield GPT-OSS 120B, GPT-OSS 20B, Qwen 3.8 27B`
    );
    // No other card leaks into the Groq selection.
    assert.equal(selected.length, 3, "exactly 3 models under Groq");
  }

  // Flag on: all 3 are Ready; flag off: all 3 are Locked — the
  // filter shows them either way (availability is a separate filter).
  const ready = resolveChatModels(true).filter(
    (model) => getProvider(model.provider) === "Groq"
  );
  assert.ok(
    ready.every((model) => !model.locked && model.apiModelId !== null),
    "with the Groq flag on, all 3 Groq models must be Ready"
  );
  const locked = resolveChatModels(false).filter(
    (model) => getProvider(model.provider) === "Groq"
  );
  assert.ok(
    locked.every((model) => model.locked && model.apiModelId === null),
    "without the flag, the same 3 Groq models must show Locked"
  );
  // The static list itself carries exactly those 3 Groq cards.
  assert.equal(
    CHAT_MODELS.filter((model) => model.provider === "Groq").length,
    3,
    "CHAT_MODELS must carry exactly 3 Groq cards"
  );
});
