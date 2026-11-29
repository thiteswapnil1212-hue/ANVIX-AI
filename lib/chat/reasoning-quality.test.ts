import test from "node:test";
import assert from "node:assert/strict";

import {
  buildVerifyPrompt,
  classifyReasoningQuestion,
  DEEP_QUOTA_COOLDOWN_MS,
  isDeepQuotaHealthy,
  isGroqDisabledForEval,
  isQuotaUnhealthyForced,
  majorityVoteFinalNumber,
  numbersAgree,
  REASONING_CHECK_NARRATION,
} from "./reasoning-quality.ts";
import { REASONING_EVAL_QUESTIONS } from "./reasoning-eval-questions.ts";

// --- Classifier: the original 12 -----------------------------------------

test("classifier: train-avg-speed is none (fast path, ~2 s, no narration)", () => {
  const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === "train-avg-speed");
  assert.equal(classifyReasoningQuestion(q!.prompt), "none");
});

test("classifier: car-avg-speed, sequence-next, shopkeeper-weight are none", () => {
  for (const id of ["car-avg-speed", "sequence-next", "shopkeeper-weight"]) {
    const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === id);
    assert.equal(classifyReasoningQuestion(q!.prompt), "none", id);
  }
});

test("classifier: all-but and how-many-months are traps", () => {
  for (const id of ["sheep-left", "months-28-days"]) {
    const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === id);
    assert.equal(classifyReasoningQuestion(q!.prompt), "trap", id);
  }
});

test("classifier: daughters-brother is a trap (each has + brother)", () => {
  const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === "daughters-brother");
  assert.equal(classifyReasoningQuestion(q!.prompt), "trap");
});

test("classifier: bat-ball is a trap (more than + together)", () => {
  const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === "bat-ball");
  assert.equal(classifyReasoningQuestion(q!.prompt), "trap");
});

test("classifier: machines-widgets and cats-mice are rate traps (N do N in N)", () => {
  for (const id of ["machines-widgets", "cats-mice"]) {
    const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === id);
    assert.equal(classifyReasoningQuestion(q!.prompt), "trap", id);
  }
});

test("classifier: shirt-discount is compute (percentage chain), algebra-reciprocal is compute (squared)", () => {
  for (const id of ["shirt-discount", "algebra-reciprocal"]) {
    const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === id);
    assert.equal(classifyReasoningQuestion(q!.prompt), "compute", id);
  }
});

test("classifier: the 8 new trap questions are traps", () => {
  for (const id of [
    "sheep-all-but-12",
    "months-30-days-exact",
    "apples-take",
    "rooster-week",
    "moses-ark",
    "survivors-buried",
    "sons-daughters-shared",
    "book-pen",
  ]) {
    const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === id);
    assert.equal(classifyReasoningQuestion(q!.prompt), "trap", id);
  }
});

test("classifier: the 4 new arithmetic questions split compute/none", () => {
  // big-multiply (long operands), discount-chain-2 (percentage
  // chain) and compound-interest (10000 is a 5-digit operand) are
  // compute; work-rate (different numbers, no long operand) stays
  // on the fast path.
  const expected: Record<string, "compute" | "none"> = {
    "big-multiply": "compute",
    "discount-chain-2": "compute",
    "compound-interest": "compute",
    "work-rate": "none",
  };
  for (const [id, kind] of Object.entries(expected)) {
    const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === id);
    assert.equal(classifyReasoningQuestion(q!.prompt), kind, id);
  }
});

test("classifier: trap wins over compute when both match", () => {
  // Bat-and-ball has numbers and "more than" — it must never reach
  // the vote, where the modal answer IS the trap answer.
  assert.equal(
    classifyReasoningQuestion(
      "A bat and a ball cost 1100 together. The bat costs 1000 more than the ball. How much does the ball cost?"
    ),
    "trap"
  );
});

test("classifier: a work-rate question with different numbers is none, not a rate trap", () => {
  assert.equal(
    classifyReasoningQuestion(
      "If 12 workers build a wall in 10 days, how many days will 15 workers take?"
    ),
    "none"
  );
});

test("classifier: a year alone is not a long operand", () => {
  assert.equal(
    classifyReasoningQuestion("What happened in the year 2026?"),
    "none"
  );
  assert.equal(
    classifyReasoningQuestion("What is 987654321 multiplied by 123456789?"),
    "compute"
  );
});

test("classifier: one percentage is not a chain", () => {
  assert.equal(
    classifyReasoningQuestion("What is 20% of 500?"),
    "none"
  );
  assert.equal(
    classifyReasoningQuestion(
      "A shirt costs Rs 1000. 20% off, then a further 10% off. Final price?"
    ),
    "compute"
  );
});

test("classifier: everyday questions are none", () => {
  for (const prompt of [
    "What is the capital of France?",
    "Explain how photosynthesis works.",
    "Write a haiku about rain.",
    "How do I make pasta?",
  ]) {
    assert.equal(classifyReasoningQuestion(prompt), "none", prompt);
  }
});

// --- Vote ------------------------------------------------------------------

test("majority vote: 2-of-3 wins, all-different is no majority", () => {
  assert.deepEqual(
    majorityVoteFinalNumber(["The answer is 12.", "12", "28"]),
    { value: "12", votes: 2, total: 3 }
  );
  assert.deepEqual(
    majorityVoteFinalNumber(["1", "3", "4"]),
    { value: null, votes: 0, total: 3 }
  );
});

test("majority vote: a failed sample does not block a 2-vote majority", () => {
  assert.deepEqual(majorityVoteFinalNumber([null, "720", "Rs 720."]), {
    value: "720",
    votes: 2,
    total: 2,
  });
});

test("majority vote: a 1-1 split with one failure is no majority", () => {
  assert.deepEqual(majorityVoteFinalNumber([null, "720", "648"]), {
    value: null,
    votes: 0,
    total: 2,
  });
});

test("majority vote: big integers compare as strings, not floats", () => {
  // 987654321 x 123456789 ≈ 1.2e17 — beyond float precision, so a
  // Number comparison would be meaningless; identical digit strings
  // are the same answer.
  const big = "121932631112635269";
  assert.deepEqual(
    majorityVoteFinalNumber([
      `The product is ${big}.`,
      `${big}`,
      "121932631112635270",
    ]),
    { value: big, votes: 2, total: 3 }
  );
});

test("majority vote: samples with no number do not count", () => {
  assert.deepEqual(
    majorityVoteFinalNumber(["I don't know.", "42", "42"]),
    { value: "42", votes: 2, total: 2 }
  );
});

test("numbersAgree: integers compare exactly, decimals within 0.01", () => {
  assert.equal(numbersAgree("12", "12"), true);
  assert.equal(numbersAgree("12", "28"), false);
  assert.equal(numbersAgree("121932631112635269", "121932631112635269"), true);
  assert.equal(numbersAgree("121932631112635269", "121932631112635270"), false);
  assert.equal(numbersAgree("75.0", "75.004"), true);
  assert.equal(numbersAgree("75.0", "75.5"), false);
  assert.equal(numbersAgree("1,000", "1000"), true);
});

// --- Quota guard -----------------------------------------------------------

test("quota guard: healthy with no 429, unhealthy within the cooldown", () => {
  const now = Date.now();
  assert.equal(isDeepQuotaHealthy(undefined, now), true);
  assert.equal(isDeepQuotaHealthy(now - 10_000, now), false);
  assert.equal(
    isDeepQuotaHealthy(now - DEEP_QUOTA_COOLDOWN_MS - 1, now),
    true
  );
  assert.equal(DEEP_QUOTA_COOLDOWN_MS, 60_000);
});

// --- Verify prompt ---------------------------------------------------------

test("verify prompt: never shows the previous answer, is trap-aware for traps", () => {
  const prompt = buildVerifyPrompt(
    "How many months in a year have 28 days?",
    "trap"
  );
  assert.match(prompt, /from scratch/);
  assert.match(prompt, /AT LEAST 28 days/);
  assert.match(prompt, /final number LAST/);
  assert.doesNotMatch(prompt, /previous answer is/i);
});

test("verify prompt: compute kind re-derives the arithmetic", () => {
  const prompt = buildVerifyPrompt(
    "What is 987654321 multiplied by 123456789?",
    "compute"
  );
  assert.match(prompt, /Recompute the arithmetic/);
  assert.match(prompt, /final number LAST/);
});

test("check narration text is the probed string", () => {
  assert.equal(REASONING_CHECK_NARRATION, "Double-checking the answer…");
});

// --- Local-only env seams --------------------------------------------------

test("env seams: off by default, on only with the exact env value", () => {
  const prevDisable = process.env.ANVIX_DISABLE_GROQ;
  const prevForce = process.env.ANVIX_FORCE_QUOTA_UNHEALTHY;
  try {
    delete process.env.ANVIX_DISABLE_GROQ;
    delete process.env.ANVIX_FORCE_QUOTA_UNHEALTHY;
    assert.equal(isGroqDisabledForEval(), false);
    assert.equal(isQuotaUnhealthyForced(), false);
    process.env.ANVIX_DISABLE_GROQ = "1";
    process.env.ANVIX_FORCE_QUOTA_UNHEALTHY = "1";
    assert.equal(isGroqDisabledForEval(), true);
    assert.equal(isQuotaUnhealthyForced(), true);
  } finally {
    if (prevDisable === undefined) delete process.env.ANVIX_DISABLE_GROQ;
    else process.env.ANVIX_DISABLE_GROQ = prevDisable;
    if (prevForce === undefined) {
      delete process.env.ANVIX_FORCE_QUOTA_UNHEALTHY;
    } else process.env.ANVIX_FORCE_QUOTA_UNHEALTHY = prevForce;
  }
});
