import test from "node:test";
import assert from "node:assert/strict";

import {
  buildInferencePrompt,
  mergeInferredLabels,
  parseInferenceLabels,
  parseInferenceReply,
  runPersonalisationInference,
  shouldRunInference,
  INFERENCE_COOLDOWN_MS,
  type InferenceRunDeps,
} from "./personalisation-inference.ts";
import type { GeneratedAssistantProposal } from "./generated-assistants.ts";

// Fixtures use everyday non-profession topics (gardening, cricket,
// recipes) — the hard rule: no profession list or examples anywhere,
// and labels come only from the user's own words.

const FIVE_MESSAGES = [
  "How often should I water tomato plants in summer?",
  "My balcony garden gets full sun in the afternoon.",
  "What is a good homemade fertiliser for tomatoes?",
  "Cricket match this Sunday — who is opening the batting?",
  "Recipe for tomato chutney with garden tomatoes?",
];

const OBJECT_REPLY = JSON.stringify({
  labels: ["gardening", "tomatoes", "cricket"],
  assistants: [
    {
      name: "Tomato Gardener",
      description: "Watering and feeding help for tomato plants.",
      instructions: "Answer tomato questions briefly.",
    },
    {
      name: "Cricket Companion",
      description: "Chat about the match.",
      instructions: "Talk cricket scores and players.",
    },
  ],
});

function baseDeps(overrides: Partial<InferenceRunDeps> = {}): {
  deps: InferenceRunDeps;
  calls: {
    model: number;
    storeLabels: number;
    storeTimestamp: number;
    storeAssistants: number;
  };
  storedAssistants: GeneratedAssistantProposal[][];
} {
  const calls = {
    model: 0,
    storeLabels: 0,
    storeTimestamp: 0,
    storeAssistants: 0,
  };
  const storedAssistants: GeneratedAssistantProposal[][] = [];
  const deps: InferenceRunDeps = {
    readProfile: async () => ({
      labels: [],
      updatedAt: null,
      rowExists: true,
    }),
    readMessages: async () => [...FIVE_MESSAGES].reverse(),
    storeLabels: async () => {
      calls.storeLabels += 1;
      return true;
    },
    storeTimestampOnly: async () => {
      calls.storeTimestamp += 1;
      return true;
    },
    generateLabels: async () => {
      calls.model += 1;
      return '["gardening", "tomatoes", "cricket"]';
    },
    readAssistantNames: async () => [],
    readDismissedAssistantNames: async () => [],
    storeGeneratedAssistants: async (assistants) => {
      calls.storeAssistants += 1;
      storedAssistants.push([...assistants]);
      return assistants.length;
    },
    now: Date.parse("2026-12-03T10:00:00.000Z"),
    ...overrides,
  };
  return { deps, calls, storedAssistants };
}

test("shouldRunInference: never ran, old, or garbage timestamps run again", () => {
  const now = Date.parse("2026-12-03T10:00:00.000Z");
  assert.equal(shouldRunInference(null, now), true);
  assert.equal(shouldRunInference(undefined, now), true);
  assert.equal(shouldRunInference("not-a-date", now), true);
  assert.equal(
    shouldRunInference(
      new Date(now - INFERENCE_COOLDOWN_MS - 1000).toISOString(),
      now
    ),
    true
  );
  assert.equal(
    shouldRunInference(
      new Date(now - INFERENCE_COOLDOWN_MS).toISOString(),
      now
    ),
    true
  );
});

test("shouldRunInference: a run inside the last 24h does not run again", () => {
  const now = Date.parse("2026-12-03T10:00:00.000Z");
  assert.equal(
    shouldRunInference(new Date(now - 60_000).toISOString(), now),
    false
  );
  assert.equal(
    shouldRunInference(
      new Date(now - INFERENCE_COOLDOWN_MS + 1000).toISOString(),
      now
    ),
    false
  );
});

test("mergeInferredLabels puts inferred first and dedupes", () => {
  assert.deepEqual(
    mergeInferredLabels(
      ["Gardening", "cricket"],
      ["cricket", "recipes", "  ", "GARDENING"]
    ),
    ["gardening", "cricket", "recipes"]
  );
  assert.deepEqual(mergeInferredLabels([], ["cricket"]), ["cricket"]);
  assert.deepEqual(mergeInferredLabels(["gardening"], []), ["gardening"]);
});

test("mergeInferredLabels drops a label subsumed by a longer one (A4 item 11)", () => {
  assert.deepEqual(
    mergeInferredLabels(["pomodoro cycles"], ["cycles", "cricket"]),
    ["pomodoro cycles", "cricket"]
  );
  assert.deepEqual(mergeInferredLabels(["capital france"], ["france"]), [
    "capital france",
  ]);
});

test("buildInferencePrompt carries the chats and no topic examples", () => {
  const prompt = buildInferencePrompt([
    "How often should I water tomato plants?",
    "Cricket match this Sunday?",
  ]);
  assert.match(prompt, /How often should I water tomato plants\?/);
  assert.match(prompt, /Cricket match this Sunday\?/);
  // One JSON object: labels (a JSON array of strings) + assistants.
  assert.match(prompt, /JSON object/i);
  assert.match(prompt, /JSON array of strings/i);
  assert.match(prompt, /"labels"/);
  assert.match(prompt, /"assistants"/);
  assert.match(prompt, /"instructions"/);
  // Hard rule: the prompt must not steer toward any audience.
  for (const word of ["engineer", "student", "business", "developer"]) {
    assert.ok(
      !prompt.toLowerCase().includes(word),
      `prompt must not mention ${word}`
    );
  }
});

test("parseInferenceReply reads the object shape", () => {
  const parsed = parseInferenceReply(OBJECT_REPLY);
  assert.deepEqual(parsed.labels, ["gardening", "tomatoes", "cricket"]);
  assert.deepEqual(
    parsed.assistants.map((assistant) => assistant.name),
    ["Tomato Gardener", "Cricket Companion"]
  );
  assert.equal(
    parsed.assistants[0].instructions,
    "Answer tomato questions briefly."
  );
});

test("parseInferenceReply tolerates a fenced object reply", () => {
  const parsed = parseInferenceReply(
    `Here it is:\n\`\`\`json\n${OBJECT_REPLY}\n\`\`\``
  );
  assert.deepEqual(parsed.labels, ["gardening", "tomatoes", "cricket"]);
  assert.equal(parsed.assistants.length, 2);
});

test("parseInferenceReply reads a bare array as labels-only", () => {
  assert.deepEqual(
    parseInferenceReply('["gardening", "cricket", "recipes"]'),
    { labels: ["gardening", "cricket", "recipes"], assistants: [] }
  );
});

test("parseInferenceReply returns empty for prose or broken JSON", () => {
  assert.deepEqual(parseInferenceReply("gardening, cricket, recipes"), {
    labels: [],
    assistants: [],
  });
  assert.deepEqual(parseInferenceReply(""), { labels: [], assistants: [] });
  assert.deepEqual(parseInferenceReply('{"labels": ["gardening"'), {
    labels: [],
    assistants: [],
  });
});

test("parseInferenceReply drops junk assistant entries but keeps the labels", () => {
  const parsed = parseInferenceReply(
    JSON.stringify({
      labels: ["gardening"],
      assistants: [
        { name: "", description: "x", instructions: "Do things." },
        { name: "Tomato Gardener", description: "", instructions: "" },
        {
          name: "Cricket Companion",
          description: "",
          instructions: "Talk cricket.",
        },
      ],
    })
  );
  assert.deepEqual(parsed.labels, ["gardening"]);
  assert.deepEqual(
    parsed.assistants.map((assistant) => assistant.name),
    ["Cricket Companion"]
  );
});

test("parseInferenceLabels reads a bare JSON array", () => {
  assert.deepEqual(
    parseInferenceLabels('["gardening", "cricket", "recipes"]'),
    ["gardening", "cricket", "recipes"]
  );
});

test("parseInferenceLabels reads a fenced reply and drops bad entries", () => {
  assert.deepEqual(
    parseInferenceLabels(
      'Here are the labels:\n```json\n["gardening", 42, "cricket", "", "gardening"]\n```'
    ),
    ["gardening", "cricket"]
  );
});

test("parseInferenceLabels returns [] for prose, empty, or broken JSON", () => {
  assert.deepEqual(parseInferenceLabels("gardening, cricket, recipes"), []);
  assert.deepEqual(parseInferenceLabels("[]"), []);
  assert.deepEqual(parseInferenceLabels('["gardening", "cricket"'), []);
  assert.deepEqual(parseInferenceLabels(""), []);
});

test("parseInferenceLabels caps at 5 labels", () => {
  // Real content words: single letters carry no content word and
  // are dropped by the stopword filter (P1-6), so the cap fixture
  // uses everyday topic words instead of "a".."g".
  assert.equal(
    parseInferenceLabels(
      '["gardening", "cricket", "recipes", "biryani", "succulents", "tulsi", "mango"]'
    ).length,
    5
  );
});

// P1-6 — a bare-verb model label must never survive parsing: it
// used to pass through and render as "More on lagaye".
test("parseInferenceLabels drops bare-verb / all-stopword model labels (P1-6)", () => {
  assert.deepEqual(
    parseInferenceLabels('["lagaye", "gardening", "how are you", "cricket"]'),
    ["gardening", "cricket"]
  );
  // A label that mixes stopwords with content words keeps only the
  // content words — the same form the extractor produces.
  assert.deepEqual(parseInferenceLabels('["ghar me tulsi ka paudha"]'), [
    "ghar tulsi paudha",
  ]);
  // A reply of only verb labels parses to [] — the caller falls
  // back to the deterministic extractor, never a verb chip.
  assert.deepEqual(parseInferenceLabels('["lagaye", "batao"]'), []);
});

// Q2-5 — the model path runs through the SAME shared stopword
// filter as the extractor: generic words in a model reply are
// dropped at parse time, exactly like the QA tokens.
test("parseInferenceLabels drops generic English words the same way (Q2-5)", () => {
  assert.deepEqual(
    parseInferenceLabels(
      '["one reply", "fast check", "gardening", "cricket"]'
    ),
    // "one reply" is all filler and drops out; "fast check"
    // keeps "fast" (fasting — the deliberate keep, not a leak).
    ["fast", "gardening", "cricket"]
  );
  // A mixed model label keeps only its content words.
  assert.deepEqual(parseInferenceLabels('["quick gardening tips"]'), [
    "gardening tips",
  ]);
  // A reply of only generic labels parses to [] — the caller
  // falls back to the deterministic extractor, never a filler chip.
  assert.deepEqual(
    parseInferenceLabels('["one reply", "please check"]'),
    []
  );
});

// Q2-5 — the merge is where inferred labels used to bypass the
// filter (audit P1): a label stored before the filter grew, or
// arriving with generic words, is cleaned here, never rendered.
test("mergeInferredLabels filters generic words through the shared filter (Q2-5)", () => {
  assert.deepEqual(
    mergeInferredLabels(
      ["one reply", "fast check", "gardening"],
      ["check", "cricket"]
    ),
    ["fast", "gardening", "cricket"]
  );
  assert.deepEqual(mergeInferredLabels(["reply"], ["one"]), []);
});

test("second call within 24h returns cached labels without calling the model", async () => {
  const { deps, calls } = baseDeps({
    readProfile: async () => ({
      labels: ["gardening", "cricket"],
      updatedAt: new Date(Date.parse("2026-12-03T10:00:00.000Z") - 60_000).toISOString(),
      rowExists: true,
    }),
  });
  const result = await runPersonalisationInference(deps);
  assert.deepEqual(result, {
    labels: ["gardening", "cricket"],
    source: "cached",
    cached: true,
    stored: true,
    assistants: [],
    // P2-8: the cached reply carries the STORED run time (when the
    // labels were actually inferred), not the time of this call.
    updatedAt: "2026-12-03T09:59:00.000Z",
  });
  assert.equal(calls.model, 0);
  assert.equal(calls.storeLabels, 0);
  assert.equal(calls.storeAssistants, 0);
});

test("model success stores labels and reports the model source", async () => {
  const { deps, calls } = baseDeps();
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "model");
  assert.deepEqual(result.labels, ["gardening", "tomatoes", "cricket"]);
  assert.equal(result.stored, true);
  assert.equal(calls.model, 1);
  assert.equal(calls.storeLabels, 1);
  // P2-8: a fresh run stamps its own (server) run time.
  assert.equal(result.updatedAt, "2026-12-03T10:00:00.000Z");
});

test("model success with an object reply stores the surviving proposals", async () => {
  const { deps, calls, storedAssistants } = baseDeps({
    generateLabels: async () => {
      calls.model += 1;
      return OBJECT_REPLY;
    },
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "model");
  assert.deepEqual(result.labels, ["gardening", "tomatoes", "cricket"]);
  assert.equal(calls.storeAssistants, 1);
  assert.deepEqual(
    storedAssistants[0].map((assistant) => assistant.name),
    ["Tomato Gardener", "Cricket Companion"]
  );
  assert.deepEqual(
    result.assistants.map((assistant) => assistant.name),
    ["Tomato Gardener", "Cricket Companion"]
  );
});

test("proposals are deduped against existing and dismissed names", async () => {
  const { deps, calls, storedAssistants } = baseDeps({
    generateLabels: async () => {
      calls.model += 1;
      return OBJECT_REPLY;
    },
    readAssistantNames: async () => ["tomato gardener"],
    readDismissedAssistantNames: async () => ["CRICKET  COMPANION"],
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "model");
  assert.equal(calls.storeAssistants, 0);
  assert.deepEqual(storedAssistants, []);
  assert.deepEqual(result.assistants, []);
});

test("a bare-array reply stores labels and no proposals", async () => {
  const { deps, calls } = baseDeps();
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "model");
  assert.deepEqual(result.assistants, []);
  assert.equal(calls.storeAssistants, 0);
});

test("a failing assistant store never fails the label run", async () => {
  const { deps, calls } = baseDeps({
    generateLabels: async () => {
      calls.model += 1;
      return OBJECT_REPLY;
    },
    storeGeneratedAssistants: async () => {
      calls.storeAssistants += 1;
      throw new Error("db down");
    },
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "model");
  assert.equal(result.stored, true);
  assert.deepEqual(result.labels, ["gardening", "tomatoes", "cricket"]);
  assert.deepEqual(result.assistants, []);
});

test("deterministic fallback never stores assistant proposals", async () => {
  const { deps, calls } = baseDeps({
    generateLabels: async () => {
      calls.model += 1;
      throw new Error("Service unavailable");
    },
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "deterministic");
  assert.equal(calls.storeAssistants, 0);
  assert.deepEqual(result.assistants, []);
});

test("fewer than 5 messages stores no proposals", async () => {
  const { deps, calls } = baseDeps({
    readMessages: async () => ["Water the tomatoes daily?"],
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "deterministic");
  assert.equal(result.reason, "not-enough-messages");
  assert.equal(calls.model, 0);
  assert.equal(calls.storeAssistants, 0);
  assert.deepEqual(result.assistants, []);
});

test("model failure falls back to the extractor and never throws", async () => {
  const { deps, calls } = baseDeps({
    generateLabels: async () => {
      calls.model += 1;
      throw new Error("Service unavailable");
    },
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "deterministic");
  assert.equal(result.stored, false);
  assert.equal(result.reason, "model-failed");
  assert.ok(result.labels.length > 0, "fallback labels come from the chats");
  assert.ok(result.labels.includes("tomato"), "labels are the chats' own words");
  // Backoff only: the timestamp moves, the fallback labels are NOT
  // stored as inferred labels.
  assert.equal(calls.storeLabels, 0);
  assert.equal(calls.storeTimestamp, 1);
});

test("no model key falls back to the extractor without throwing", async () => {
  const { deps, calls } = baseDeps({ generateLabels: null });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "deterministic");
  assert.equal(result.reason, "no-model-key");
  assert.ok(result.labels.length > 0);
  assert.equal(calls.model, 0);
});

test("an empty model reply falls back to the extractor", async () => {
  const { deps } = baseDeps({
    generateLabels: async () => "I could not summarise these chats.",
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "deterministic");
  assert.equal(result.reason, "model-empty");
  assert.ok(result.labels.length > 0);
});

test("fewer than 5 messages returns extractor labels and stores nothing", async () => {
  const { deps, calls } = baseDeps({
    readMessages: async () => ["Water the tomatoes daily?"],
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "deterministic");
  assert.equal(result.reason, "not-enough-messages");
  assert.equal(result.stored, false);
  assert.equal(calls.model, 0);
  assert.equal(calls.storeLabels, 0);
  assert.equal(calls.storeTimestamp, 0);
});

test("unreadable profile (columns not applied live) still runs the model but stores nothing", async () => {
  const { deps, calls } = baseDeps({
    readProfile: async () => null,
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "model");
  assert.equal(result.stored, false);
  assert.equal(calls.model, 1);
});

test("a missing profile row never stores (no row is created)", async () => {
  const { deps, calls } = baseDeps({
    readProfile: async () => ({
      labels: [],
      updatedAt: null,
      rowExists: false,
    }),
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "model");
  assert.equal(result.stored, false);
  assert.equal(calls.storeLabels, 0);
});

test("a failing message read never throws — it yields an empty deterministic result", async () => {
  const { deps } = baseDeps({
    readMessages: async () => {
      throw new Error("db down");
    },
  });
  const result = await runPersonalisationInference(deps);
  assert.equal(result.source, "deterministic");
  assert.deepEqual(result.labels, []);
});
