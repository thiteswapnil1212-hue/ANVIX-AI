import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_GENERATED_ASSISTANTS_PER_RUN,
  cleanAssistantProposal,
  cleanAssistantProposals,
  dedupeGeneratedProposals,
  normalizeAssistantName,
  splitSavedAssistants,
  type GeneratedAssistantProposal,
} from "./generated-assistants.ts";
import type { AssistantRecord } from "./assistants.ts";

// Fixtures use everyday non-profession topics (gardening, cricket,
// recipes) — the hard rule: no profession list or examples anywhere,
// and proposals come only from the user's own words.

function record(overrides: Partial<AssistantRecord> = {}): AssistantRecord {
  return {
    id: "id-1",
    ownerId: "user-1",
    name: "Tomato Gardener",
    description: "",
    instructions: "Help with tomato plants.",
    fileIds: [],
    toolsEnabled: ["web"],
    mode: null,
    isPublic: false,
    shareToken: "token",
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
    ...overrides,
  };
}

const GARDEN_PROPOSAL: GeneratedAssistantProposal = {
  name: "Tomato Gardener",
  description: "Watering and feeding help for tomato plants.",
  instructions: "Answer tomato questions briefly and ask what the plant looks like first.",
};

test("normalizeAssistantName folds case and spacing", () => {
  assert.equal(normalizeAssistantName("  Tomato   Gardener "), "tomato gardener");
  assert.equal(normalizeAssistantName("CRICKET"), "cricket");
  assert.equal(normalizeAssistantName(""), "");
});

test("cleanAssistantProposal keeps a valid proposal", () => {
  assert.deepEqual(cleanAssistantProposal({ ...GARDEN_PROPOSAL }), GARDEN_PROPOSAL);
});

test("cleanAssistantProposal drops proposals with no name or no instructions", () => {
  assert.equal(cleanAssistantProposal({ name: "", description: "x", instructions: "Do things." }), null);
  assert.equal(cleanAssistantProposal({ name: "Tomato Gardener", description: "x", instructions: "   " }), null);
  assert.equal(cleanAssistantProposal({ name: "Tomato Gardener" }), null);
  assert.equal(cleanAssistantProposal("Tomato Gardener"), null);
  assert.equal(cleanAssistantProposal(null), null);
});

test("cleanAssistantProposal truncates overlong instructions instead of dropping", () => {
  const cleaned = cleanAssistantProposal({
    ...GARDEN_PROPOSAL,
    instructions: "x".repeat(5000),
  });
  assert.ok(cleaned);
  assert.equal(cleaned?.instructions.length, 1000);
  assert.equal(cleaned?.name, "Tomato Gardener");
});

test("cleanAssistantProposal truncates an overlong description", () => {
  const cleaned = cleanAssistantProposal({
    ...GARDEN_PROPOSAL,
    description: "y".repeat(900),
  });
  assert.ok(cleaned);
  assert.equal(cleaned?.description.length, 500);
});

test("cleanAssistantProposal drops a name over the shared 80-char cap", () => {
  assert.equal(
    cleanAssistantProposal({ ...GARDEN_PROPOSAL, name: "n".repeat(81) }),
    null
  );
});

test("cleanAssistantProposals dedupes by normalised name and caps at 3", () => {
  const cleaned = cleanAssistantProposals([
    GARDEN_PROPOSAL,
    { ...GARDEN_PROPOSAL, name: "  tomato   gardener " },
    { name: "Cricket Companion", description: "", instructions: "Talk cricket." },
    { name: "Recipe Helper", description: "", instructions: "Suggest recipes." },
    { name: "Fourth", description: "", instructions: "Too many." },
    { name: "", description: "", instructions: "No name." },
  ]);
  assert.equal(cleaned.length, MAX_GENERATED_ASSISTANTS_PER_RUN);
  assert.deepEqual(
    cleaned.map((proposal) => proposal.name),
    ["Tomato Gardener", "Cricket Companion", "Recipe Helper"]
  );
});

test("cleanAssistantProposals reads non-arrays as []", () => {
  assert.deepEqual(cleanAssistantProposals("nope"), []);
  assert.deepEqual(cleanAssistantProposals(null), []);
  assert.deepEqual(cleanAssistantProposals(undefined), []);
});

test("dedupeGeneratedProposals drops existing and dismissed names", () => {
  const kept = dedupeGeneratedProposals(
    [
      GARDEN_PROPOSAL,
      { name: "Cricket Companion", description: "", instructions: "Talk cricket." },
      { name: "Recipe Helper", description: "", instructions: "Suggest recipes." },
    ],
    ["tomato gardener"],
    ["RECIPE  HELPER"]
  );
  assert.deepEqual(
    kept.map((proposal) => proposal.name),
    ["Cricket Companion"]
  );
});

test("dedupeGeneratedProposals is case- and spacing-insensitive", () => {
  const kept = dedupeGeneratedProposals(
    [GARDEN_PROPOSAL],
    ["  TOMATO   Gardener "],
    []
  );
  assert.deepEqual(kept, []);
});

test("dedupeGeneratedProposals caps survivors at 3", () => {
  const proposals: GeneratedAssistantProposal[] = [1, 2, 3, 4].map((n) => ({
    name: `Topic ${n}`,
    description: "",
    instructions: "Help.",
  }));
  assert.equal(dedupeGeneratedProposals(proposals, [], []).length, 3);
});

test("splitSavedAssistants separates generated from user-made", () => {
  const { generated, user } = splitSavedAssistants([
    record({ id: "g1", name: "Tomato Gardener", origin: "generated" }),
    record({ id: "u1", name: "My Notes", origin: "user" }),
    record({ id: "u2", name: "Old One" }),
  ]);
  assert.deepEqual(
    generated.map((assistant) => assistant.id),
    ["g1"]
  );
  // Absent origin reads as user-created (pre-0024 rows).
  assert.deepEqual(
    user.map((assistant) => assistant.id),
    ["u1", "u2"]
  );
});

test("splitSavedAssistants reads an empty list as empty", () => {
  assert.deepEqual(splitSavedAssistants([]), { generated: [], user: [] });
});
