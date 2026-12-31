import test from "node:test";
import assert from "node:assert/strict";

import {
  extractFinalNumber,
  scoreAnswer,
  type EvalQuestion,
} from "./reasoning-eval.ts";
import { REASONING_EVAL_QUESTIONS } from "./reasoning-eval-questions.ts";

function numberQuestion(value: number): EvalQuestion {
  return {
    id: "test",
    prompt: "test",
    expected: String(value),
    match: { kind: "number", value },
  };
}

test("extractFinalNumber takes the last number, not the working", () => {
  assert.equal(
    extractFinalNumber("Total distance 150 km over 2 hours, so 150 / 2 = 75 km/h."),
    75
  );
  assert.equal(extractFinalNumber("Rs 1,000 after discount is Rs 720."), 720);
  assert.equal(extractFinalNumber("No numbers here."), null);
});

test("a correct final answer passes even with working shown", () => {
  const score = scoreAnswer(
    numberQuestion(75),
    "Distance = 60 + 90 = 150 km. Time = 45 + 75 = 120 min = 2 h. Average = 150 / 2 = 75 km/h."
  );
  assert.equal(score.pass, true);
});

test("a wrong final number fails even when the working mentions the right one", () => {
  // Classic trap answer: the working contains 75 but the verdict is 100.
  const score = scoreAnswer(
    numberQuestion(75),
    "150 km in 2 hours is 75 km/h, but with traffic it is 100 km/h."
  );
  assert.equal(score.pass, false);
});

test("an endpoint error marker fails, never scores the text", () => {
  const score = scoreAnswer(
    numberQuestion(42),
    "[An error occurred while generating the response.]"
  );
  assert.equal(score.pass, false);
  assert.match(score.detail, /endpoint error/);
});

test("empty replies fail", () => {
  assert.equal(scoreAnswer(numberQuestion(9), "   ").pass, false);
});

test("contains matching requires every phrase", () => {
  const question: EvalQuestion = {
    id: "test",
    prompt: "test",
    expected: "all months",
    match: { kind: "contains", phrases: ["every month", "28 days"] },
  };
  assert.equal(
    scoreAnswer(question, "Every month has at least 28 days.").pass,
    true
  );
  assert.equal(
    scoreAnswer(question, "Every month has days.").pass,
    false
  );
});

// --- Scorer artifacts (R9) -------------------------------------------------

test("moses-ark: contains-kind passes the recorded correct reply, rejects one-name answers", () => {
  const question = REASONING_EVAL_QUESTIONS.find(
    (q) => q.id === "moses-ark"
  )!;
  assert.equal(question.match.kind, "contains");
  assert.equal(
    scoreAnswer(
      question,
      "None – Moses didn't take any animals; it was Noah"
    ).pass,
    true
  );
  assert.equal(
    scoreAnswer(question, "Moses took two animals of each kind.").pass,
    false
  );
  assert.equal(
    scoreAnswer(question, "Noah's Ark had two of each kind.").pass,
    false
  );
});

test("big-multiply: contains-kind passes the recorded reply shape, rejects a wrong product", () => {
  const question = REASONING_EVAL_QUESTIONS.find(
    (q) => q.id === "big-multiply"
  )!;
  assert.equal(question.match.kind, "contains");
  // Recorded failure shape: exact product present, operand
  // restated at the end (last-number extraction picked the
  // operand and failed it).
  assert.equal(
    scoreAnswer(
      question,
      "987654321 × 123456789 = 121932631112635269.\n\nRestating: 987654321 × 123456789."
    ).pass,
    true
  );
  assert.equal(
    scoreAnswer(
      question,
      "987654321 × 123456789 = 121932631112635270."
    ).pass,
    false
  );
});

test("the eval set has 24 questions with unique ids", () => {
  assert.equal(REASONING_EVAL_QUESTIONS.length, 24);
  const ids = new Set(REASONING_EVAL_QUESTIONS.map((q) => q.id));
  assert.equal(ids.size, 24);
  // The three live-baseline seeds are in the set.
  for (const seed of ["train-avg-speed", "sheep-left", "shirt-discount"]) {
    assert.ok(ids.has(seed), `missing seed question ${seed}`);
  }
  for (const q of REASONING_EVAL_QUESTIONS) {
    assert.ok(q.prompt.length > 0);
    assert.ok(q.expected.length > 0);
  }
});


test("extractFinalNumber prefers Answer: and skips trailing year/id (L9)", () => {
  assert.equal(extractFinalNumber("Working 150/2.\nAnswer: 75\nChecked in 2026."), 75);
  assert.equal(extractFinalNumber("So it is 75 km/h, as of 2026"), 75);
  assert.equal(extractFinalNumber("The count is 12. See PR #1234"), 12);
});
