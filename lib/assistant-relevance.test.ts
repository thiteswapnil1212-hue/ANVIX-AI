import test from "node:test";
import assert from "node:assert/strict";

import {
  ASSISTANT_RELEVANCE_THRESHOLD,
  isAssistantRelevant,
  splitStartersByRelevance,
} from "./assistant-relevance.ts";
import { STARTER_ASSISTANTS } from "./assistants.ts";
import { freshScore } from "./personalisation.ts";
import { buildDynamicChips } from "./personalisation-dynamic.ts";

// Per-user assistants (Part B): the relevance rule is
// matchScore(L, name + " " + description) >= 0.5 for some user
// label L. Fixtures use everyday topics on purpose — the rule must
// work for ANY label, not one audience.

const NOW = 1_800_000_000_000;

const CRICKET_COACH = {
  name: "Cricket Coach",
  description: "Batting drills and fielding practice for weekend games.",
};

test("relevance threshold is the existing dynamic-dedupe threshold (0.5)", () => {
  assert.equal(ASSISTANT_RELEVANCE_THRESHOLD, 0.5);
});

test("single-word label exact hit is relevant (score 1.0)", () => {
  assert.equal(isAssistantRelevant(CRICKET_COACH, ["cricket"]), true);
  assert.equal(isAssistantRelevant(CRICKET_COACH, ["batting"]), true);
});

test("two-word label with one word present is relevant (score 0.5)", () => {
  // "cricket" is in the text, "cooking" is not: 1 of 2 tokens.
  assert.equal(
    isAssistantRelevant(CRICKET_COACH, ["cricket cooking"]),
    true
  );
});

test("below 0.5 is excluded (one of three words present)", () => {
  assert.equal(
    isAssistantRelevant(CRICKET_COACH, ["cricket cooking baking"]),
    false
  );
  assert.equal(isAssistantRelevant(CRICKET_COACH, ["gardening"]), false);
  assert.equal(isAssistantRelevant(CRICKET_COACH, [""]), false);
});

test("empty labels match nothing (the picker treats that as cold start)", () => {
  assert.equal(isAssistantRelevant(CRICKET_COACH, []), false);
});

test("no labels/topics is a cold start: the full starter list, unfiltered", () => {
  const split = splitStartersByRelevance(STARTER_ASSISTANTS, [], null);
  assert.deepEqual(
    split.visible.map((starter) => starter.name),
    STARTER_ASSISTANTS.map((starter) => starter.name)
  );
  assert.equal(split.hiddenCount, 0);
  assert.equal(split.filtered, false);
});

test("labels matching no starter fall back to the full list (A4 item 12)", () => {
  // Labels exist ("gardening" matches neither starter) but the
  // picker must never show a bare "Starters" heading with nothing
  // under it — no-match behaves like cold start.
  const split = splitStartersByRelevance(
    STARTER_ASSISTANTS,
    ["gardening"],
    null
  );
  assert.deepEqual(
    split.visible.map((starter) => starter.name),
    STARTER_ASSISTANTS.map((starter) => starter.name)
  );
  assert.equal(split.hiddenCount, 0);
  assert.equal(split.filtered, false);
});

test("labels filter starters to the relevant ones only", () => {
  const split = splitStartersByRelevance(STARTER_ASSISTANTS, ["dsa"], null);
  assert.deepEqual(
    split.visible.map((starter) => starter.name),
    ["DSA Interview Coach"]
  );
  assert.equal(split.hiddenCount, 1);
  assert.equal(split.filtered, true);

  const resume = splitStartersByRelevance(
    STARTER_ASSISTANTS,
    ["resume"],
    null
  );
  assert.deepEqual(
    resume.visible.map((starter) => starter.name),
    ["Resume Reviewer"]
  );
  assert.equal(resume.hiddenCount, 1);
});

test("the currently selected starter is never hidden by the filter", () => {
  const split = splitStartersByRelevance(
    STARTER_ASSISTANTS,
    ["dsa"],
    "Resume Reviewer"
  );
  assert.deepEqual(
    split.visible.map((starter) => starter.name),
    ["DSA Interview Coach", "Resume Reviewer"]
  );
  assert.equal(split.hiddenCount, 0);
  assert.equal(split.filtered, false);
});

// Composition (leak-fix end to end at the pure-function level):
// with no labels, nothing personalised appears and nothing is
// promoted; with a label, the matching assistant scores relevant
// and the matching chip appears.
test("no labels yields zero dynamic chips and no assistant promotion", () => {
  assert.deepEqual(
    buildDynamicChips({ topics: [], staticTexts: [] }),
    []
  );
  const items = STARTER_ASSISTANTS.map((starter) => ({
    id: `starter:${starter.name}`,
    text: `${starter.name} ${starter.description}`,
  }));
  const dsa = items.find((item) => item.id.includes("DSA"))!;
  const resume = items.find((item) => item.id.includes("Resume"))!;
  assert.equal(
    freshScore(dsa, [], {}, { now: NOW }),
    freshScore(resume, [], {}, { now: NOW }),
    "with no labels neither assistant outscores the other"
  );
});

test("one label promotes its assistant and yields its dynamic chip", () => {
  const items = STARTER_ASSISTANTS.map((starter) => ({
    id: `starter:${starter.name}`,
    text: `${starter.name} ${starter.description}`,
  }));
  const dsa = items.find((item) => item.id.includes("DSA"))!;
  const resume = items.find((item) => item.id.includes("Resume"))!;
  assert.ok(
    freshScore(dsa, ["dsa"], {}, { now: NOW }) >
      freshScore(resume, ["dsa"], {}, { now: NOW }),
    "the DSA assistant outscores the resume one for a dsa label"
  );
  const dsaStarter = STARTER_ASSISTANTS.find((starter) =>
    starter.name.includes("DSA")
  )!;
  const resumeStarter = STARTER_ASSISTANTS.find((starter) =>
    starter.name.includes("Resume")
  )!;
  assert.equal(isAssistantRelevant(dsaStarter, ["dsa"]), true);
  assert.equal(isAssistantRelevant(resumeStarter, ["dsa"]), false);
  const chips = buildDynamicChips({
    topics: [{ phrase: "dsa", source: "inferred-label", lastAt: 0 }],
    staticTexts: [],
  });
  assert.equal(chips.length, 1);
  assert.equal(chips[0].label, "More on dsa");
});
