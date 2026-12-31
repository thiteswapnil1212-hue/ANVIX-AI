import test from "node:test";
import assert from "node:assert/strict";

import {
  buildVerifyPrompt,
  classifyReasoningQuestion,
  DEEP_QUOTA_COOLDOWN_MS,
  DEEP_QUOTA_LATCH_WINDOW_MS,
  DEEP_QUOTA_PROBE_EVERY_N_REQUESTS,
  firstDisagreeingVerifyIndex,
  isDeepQuotaHealthy,
  isDeepQuotaLatched,
  isGroqDisabledForEval,
  isQuotaUnhealthyForced,
  isR6BufferedDeepDisabled,
  majorityVoteFinalNumber,
  nextDeepQuotaResetMs,
  numbersAgree,
  parseAllButCondition,
  parseBatBallCondition,
  parseMonthsCondition,
  parseRateCondition,
  parseSiblingsCondition,
  recordDeep429,
  REASONING_CHECK_NARRATION,
  shouldProbeDeepQuota,
  trapShape,
  verifyModelOrder,
  verifyModelPair,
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

// --- Quota latch (R7) -----------------------------------------------------

test("quota latch: next reset is the coming 08:00 UTC, never today past it", () => {
  const sevenUtc = Date.UTC(2026, 11, 1, 7, 0, 0);
  assert.equal(
    nextDeepQuotaResetMs(sevenUtc),
    Date.UTC(2026, 11, 1, 8, 0, 0)
  );
  const nineUtc = Date.UTC(2026, 11, 1, 9, 0, 0);
  assert.equal(
    nextDeepQuotaResetMs(nineUtc),
    Date.UTC(2026, 11, 2, 8, 0, 0)
  );
  // Exactly at the reset: the NEXT day's reset (strictly after).
  const eightUtc = Date.UTC(2026, 11, 1, 8, 0, 0);
  assert.equal(
    nextDeepQuotaResetMs(eightUtc),
    Date.UTC(2026, 11, 2, 8, 0, 0)
  );
});

test("quota latch: arms after two 429s within 10 minutes, not one", () => {
  const t = Date.UTC(2026, 11, 1, 7, 0, 0);
  assert.equal(isDeepQuotaLatched([], t), false);
  assert.equal(isDeepQuotaLatched([t], t), false);
  assert.equal(isDeepQuotaLatched([t, t + 5 * 60_000], t + 5 * 60_000), true);
  // Exactly at the window edge still counts as a pair.
  assert.equal(
    isDeepQuotaLatched([t, t + DEEP_QUOTA_LATCH_WINDOW_MS], t),
    true
  );
  // 11 minutes apart: no pair, no latch.
  assert.equal(isDeepQuotaLatched([t, t + 11 * 60_000], t), false);
  // A later pair arms even when an earlier 429 is outside it.
  assert.equal(
    isDeepQuotaLatched(
      [t, t + 11 * 60_000, t + 16 * 60_000],
      t + 16 * 60_000
    ),
    true
  );
});

test("quota latch: holds until the reset, then clears", () => {
  const t = Date.UTC(2026, 11, 1, 7, 0, 0);
  const pair = [t, t + 5 * 60_000];
  // 55 minutes later (07:55 UTC) — still before the 08:00 reset.
  assert.equal(isDeepQuotaLatched(pair, t + 55 * 60_000), true);
  // At the reset exactly, the latch clears.
  assert.equal(
    isDeepQuotaLatched(pair, Date.UTC(2026, 11, 1, 8, 0, 0)),
    false
  );
  // And it stays clear the next day.
  assert.equal(
    isDeepQuotaLatched(pair, Date.UTC(2026, 11, 2, 9, 0, 0)),
    false
  );
});

test("quota latch: recordDeep429 appends and caps the history", () => {
  const t = Date.UTC(2026, 11, 1, 7, 0, 0);
  assert.deepEqual(recordDeep429([], t), [t]);
  assert.deepEqual(recordDeep429([t], t + 1), [t, t + 1]);
  let history: number[] = [];
  for (let i = 0; i < 12; i++) history = recordDeep429(history, t + i);
  assert.equal(history.length, 10);
  assert.deepEqual(history, [
    t + 2, t + 3, t + 4, t + 5, t + 6,
    t + 7, t + 8, t + 9, t + 10, t + 11,
  ]);
});

test("quota latch: probe every Nth latched request, never the first", () => {
  assert.equal(DEEP_QUOTA_PROBE_EVERY_N_REQUESTS, 10);
  assert.equal(shouldProbeDeepQuota(0), false);
  assert.equal(shouldProbeDeepQuota(1), false);
  assert.equal(shouldProbeDeepQuota(9), false);
  assert.equal(shouldProbeDeepQuota(10), true);
  assert.equal(shouldProbeDeepQuota(11), false);
  assert.equal(shouldProbeDeepQuota(20), true);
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

// --- Months-verify-fix: trap verify must restate + enumerate ----------

test("trap verify prompt: forces restatement + enumeration before the number", () => {
  const prompt = buildVerifyPrompt(
    "How many months in a year have 28 days?",
    "trap"
  );
  assert.match(prompt, /restate the question's key condition/i);
  assert.match(prompt, /ENUMERATE the cases/i);
  assert.match(prompt, /list all twelve months/i);
  assert.match(prompt, /Count from your enumeration/i);
  // The old shortcut instruction is gone for traps: one line of
  // working let the verifier pattern-complete to the instinctive 28.
  assert.doesNotMatch(prompt, /at most one line of working/i);
  // Taxonomy and final-number-last still hold.
  assert.match(prompt, /AT LEAST 28 days/);
  assert.match(prompt, /final number LAST, on its own line/);
});

test("trap verify prompt: compute kind keeps the one-line working (out of scope)", () => {
  const prompt = buildVerifyPrompt(
    "What is 987654321 multiplied by 123456789?",
    "compute"
  );
  assert.match(prompt, /at most one line of working/);
  assert.doesNotMatch(prompt, /ENUMERATE the cases/i);
});

// --- Months-verify-fix: verify must not prefer the candidate's model --

test("verifyModelOrder: first entry is a different model, candidate stays as fallback", () => {
  const chain = [
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "openai/gpt-oss-20b",
  ] as const;
  // Candidate 120B → Qwen verifies first (different family), 120B last.
  assert.deepEqual(verifyModelOrder(chain[0], chain), [
    "qwen/qwen3.8-27b",
    "openai/gpt-oss-20b",
    "openai/gpt-oss-120b",
  ]);
  // Candidate Qwen → 120B verifies first, Qwen last.
  assert.deepEqual(verifyModelOrder(chain[1], chain), [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b",
  ]);
  // Candidate 20B → 120B verifies first, 20B last.
  assert.deepEqual(verifyModelOrder(chain[2], chain), [
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "openai/gpt-oss-20b",
  ]);
  // Every entry still present exactly once — no model dropped.
  for (const candidate of chain) {
    assert.deepEqual(
      [...verifyModelOrder(candidate, chain)].sort(),
      [...chain].sort()
    );
  }
});

test("verifyModelOrder: unknown candidate or one-model chain returns the chain unchanged", () => {
  assert.deepEqual(
    verifyModelOrder("other-model", ["a", "b"] as const),
    ["a", "b"]
  );
  assert.deepEqual(verifyModelOrder("only", ["only"] as const), ["only"]);
});

// --- months-verify-v2: trap shape ------------------------------------------

test("trapShape: every trap shape is named, non-traps are null", () => {
  assert.equal(trapShape("How many months have 28 days?"), "months");
  assert.equal(
    trapShape("How many months have exactly 30 days?"),
    "months"
  );
  assert.equal(
    trapShape("Sara has 3 daughters. Each daughter has 1 brother. How many children does Sara have?"),
    "siblings"
  );
  assert.equal(
    trapShape("A bat and a ball cost $1.10 together. The bat costs $1.00 more than the ball. How much does the ball cost?"),
    "bat-ball"
  );
  assert.equal(
    trapShape("If 5 machines make 5 widgets in 5 minutes, how many widgets do 100 machines make in 5 minutes?"),
    "rate"
  );
  assert.equal(
    trapShape("There are 20 sheep. All but 8 run away. How many are left?"),
    "all-but"
  );
  assert.equal(
    trapShape("How many animals of each kind did Moses take on the ark?"),
    "moses"
  );
  assert.equal(
    trapShape("A rooster lays an egg on a roof. Which side does it roll down?"),
    "rooster"
  );
  assert.equal(
    trapShape("A plane crashes on the border. Where are the survivors buried?"),
    "survivors"
  );
  assert.equal(
    trapShape("If you have 3 apples and take 2, how many do you have?"),
    "apples"
  );
  assert.equal(
    trapShape("Ravi has 5 more than Sita. Together they have 25. How many does Ravi have?"),
    "more-than-together"
  );
  assert.equal(trapShape("What is 7 times 8?"), null);
  assert.equal(trapShape("What is the capital of France?"), null);
});

test("trapShape: first match wins, same order as the classifier", () => {
  // Bat-and-ball also matches "more than + together" — the shape is
  // bat-ball, and the classifier still calls it a trap either way.
  assert.equal(
    trapShape("A bat and a ball cost $1.10 together. The bat costs $1.00 more than the ball. How much does the ball cost?"),
    "bat-ball"
  );
  for (const question of REASONING_EVAL_QUESTIONS) {
    assert.equal(
      trapShape(question.prompt) !== null,
      classifyReasoningQuestion(question.prompt) === "trap",
      question.id
    );
  }
});

test("verifyModelPair: both entries differ from the candidate on a 3-model chain", () => {
  const chain = ["m120", "mQwen", "m20"] as const;
  assert.deepEqual(verifyModelPair("m120", chain), ["mQwen", "m20"]);
  assert.deepEqual(verifyModelPair("mQwen", chain), ["m120", "m20"]);
  assert.deepEqual(verifyModelPair("m20", chain), ["m120", "mQwen"]);
  // Degenerate one-model chain: the pair repeats the only model —
  // documented, not hidden; the second call is a repeat.
  assert.deepEqual(verifyModelPair("only", ["only"] as const), [
    "only",
    "only",
  ]);
});

test("firstDisagreeingVerifyIndex: strict rule — either verifier disagreeing falls through", () => {
  // Months case: candidate 28, first verifier 12 → index 0.
  assert.equal(
    firstDisagreeingVerifyIndex("28", ["12", "28"]),
    0
  );
  // Second verifier is the one that disagrees.
  assert.equal(
    firstDisagreeingVerifyIndex("28", ["28", "12"]),
    1
  );
  // Both agree → no disagreement.
  assert.equal(
    firstDisagreeingVerifyIndex("12", ["12", "12"]),
    null
  );
  // An abstaining verifier (null) never counts as a disagreement.
  assert.equal(
    firstDisagreeingVerifyIndex("28", [null, "28"]),
    null
  );
  assert.equal(
    firstDisagreeingVerifyIndex("28", [null, null]),
    null
  );
  // No candidate number → nothing to contradict.
  assert.equal(
    firstDisagreeingVerifyIndex(null, ["12", "28"]),
    null
  );
  // Decimals use the same 0.01 tolerance as numbersAgree.
  assert.equal(
    firstDisagreeingVerifyIndex("0.05", ["0.051", "0.05"]),
    null
  );
  assert.equal(
    firstDisagreeingVerifyIndex("0.05", ["0.05", "0.10"]),
    1
  );
});

test("check narration text is the probed string", () => {
  assert.equal(REASONING_CHECK_NARRATION, "Double-checking the answer…");
});

// --- Local-only env seams --------------------------------------------------

test("env seams: off by default, on only with the exact env value", () => {
  const prevDisable = process.env.ANVIX_DISABLE_GROQ;
  const prevForce = process.env.ANVIX_FORCE_QUOTA_UNHEALTHY;
  const prevR6 = process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP;
  try {
    delete process.env.ANVIX_DISABLE_GROQ;
    delete process.env.ANVIX_FORCE_QUOTA_UNHEALTHY;
    delete process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP;
    assert.equal(isGroqDisabledForEval(), false);
    assert.equal(isQuotaUnhealthyForced(), false);
    assert.equal(isR6BufferedDeepDisabled(), false);
    process.env.ANVIX_DISABLE_GROQ = "1";
    process.env.ANVIX_FORCE_QUOTA_UNHEALTHY = "1";
    process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP = "1";
    assert.equal(isGroqDisabledForEval(), true);
    assert.equal(isQuotaUnhealthyForced(), true);
    assert.equal(isR6BufferedDeepDisabled(), true);
    // Any other value leaves the seam off.
    process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP = "true";
    assert.equal(isR6BufferedDeepDisabled(), false);
  } finally {
    if (prevDisable === undefined) delete process.env.ANVIX_DISABLE_GROQ;
    else process.env.ANVIX_DISABLE_GROQ = prevDisable;
    if (prevForce === undefined) {
      delete process.env.ANVIX_FORCE_QUOTA_UNHEALTHY;
    } else process.env.ANVIX_FORCE_QUOTA_UNHEALTHY = prevForce;
    if (prevR6 === undefined) {
      delete process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP;
    } else process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP = prevR6;
  }
});

// --- Deterministic trap conditions (months-deterministic) ------------------

test("months condition: bare 'have 28 days' reads as at-least", () => {
  const q = REASONING_EVAL_QUESTIONS.find((x) => x.id === "months-28-days");
  assert.deepEqual(parseMonthsCondition(q!.prompt), {
    threshold: 28,
    qualifier: "at-least",
  });
});

test("months condition: 'exactly 30 days' reads as exactly", () => {
  const q = REASONING_EVAL_QUESTIONS.find(
    (x) => x.id === "months-30-days-exact"
  );
  assert.deepEqual(parseMonthsCondition(q!.prompt), {
    threshold: 30,
    qualifier: "exactly",
  });
});

test("months condition: 'at least' and 'exactly 28' variants parse", () => {
  assert.deepEqual(
    parseMonthsCondition("How many months have at least 28 days?"),
    { threshold: 28, qualifier: "at-least" }
  );
  assert.deepEqual(
    parseMonthsCondition("How many months have exactly 28 days?"),
    { threshold: 28, qualifier: "exactly" }
  );
  assert.equal(
    parseMonthsCondition("How many days are there in February?"),
    null
  );
  assert.equal(
    parseMonthsCondition("What is the average speed?"),
    null
  );
});

test("siblings condition: daughters-brother and sons-daughters parse", () => {
  const daughters = REASONING_EVAL_QUESTIONS.find(
    (x) => x.id === "daughters-brother"
  );
  assert.deepEqual(parseSiblingsCondition(daughters!.prompt), {
    firstCount: 3,
    firstKind: "daughters",
    secondCount: 1,
    secondKind: "brother",
  });
  const sons = REASONING_EVAL_QUESTIONS.find(
    (x) => x.id === "sons-daughters-shared"
  );
  assert.deepEqual(parseSiblingsCondition(sons!.prompt), {
    firstCount: 5,
    firstKind: "sons",
    secondCount: 1,
    secondKind: "sister",
  });
  assert.equal(
    parseSiblingsCondition("How many siblings do you have?"),
    null
  );
});

test("bat-ball condition: bat-ball and book-pen parse to the cheaper item", () => {
  const batBall = REASONING_EVAL_QUESTIONS.find((x) => x.id === "bat-ball");
  assert.deepEqual(parseBatBallCondition(batBall!.prompt), {
    total: 110,
    diff: 100,
    currency: "Rs",
    askedItem: "ball",
    askedIsCheaper: true,
    minorUnit: 1,
  });
  const bookPen = REASONING_EVAL_QUESTIONS.find((x) => x.id === "book-pen");
  assert.deepEqual(parseBatBallCondition(bookPen!.prompt), {
    total: 110,
    diff: 100,
    currency: "Rs",
    askedItem: "pen",
    askedIsCheaper: true,
    minorUnit: 1,
  });
});

test("bat-ball condition: decimal amounts parse in minor units; odd difference and 3-decimal amounts stay uncovered", () => {
  // $1.10 together, $1.00 more → the ball costs 5 cents (minorUnit 100).
  assert.deepEqual(
    parseBatBallCondition(
      "A bat and a ball cost $1.10 together. The bat costs $1.00 more than the ball. How much does the ball cost?"
    ),
    {
      total: 1.1,
      diff: 1,
      currency: "$",
      askedItem: "ball",
      askedIsCheaper: true,
      minorUnit: 100,
    }
  );
  // The expensive item asked: ($1.10 + $1.00) / 2 = $1.05.
  assert.deepEqual(
    parseBatBallCondition(
      "A bat and a ball cost $1.10 together. The bat costs $1.00 more than the ball. How much does the bat cost?"
    ),
    {
      total: 1.1,
      diff: 1,
      currency: "$",
      askedItem: "bat",
      askedIsCheaper: false,
      minorUnit: 100,
    }
  );
  // (110 - 99) is odd → the price would be fractional, not covered.
  assert.equal(
    parseBatBallCondition(
      "A bat and a ball cost Rs 110 together. The bat costs Rs 99 more than the ball. How much does the ball cost in rupees?"
    ),
    null
  );
  // A half-cent price ($1.10 - $1.05 = $0.05, odd in cents) is not covered.
  assert.equal(
    parseBatBallCondition(
      "A bat and a ball cost $1.10 together. The bat costs $1.05 more than the ball. How much does the ball cost?"
    ),
    null
  );
  // More than 2 decimal places is not a currency amount.
  assert.equal(
    parseBatBallCondition(
      "A bat and a ball cost $1.105 together. The bat costs $1.000 more than the ball. How much does the ball cost?"
    ),
    null
  );
  assert.equal(
    parseBatBallCondition("A bat costs Rs 50."),
    null
  );
});

test("all-but condition: the number after 'all but' is what remains", () => {
  const sheep = REASONING_EVAL_QUESTIONS.find(
    (x) => x.id === "sheep-all-but-12"
  );
  assert.deepEqual(parseAllButCondition(sheep!.prompt), { remain: 12 });
  assert.deepEqual(
    parseAllButCondition("There are 40 birds. All but 7 fly away. How many are left?"),
    { remain: 7 }
  );
  // A decimal count is not a count of things.
  assert.equal(
    parseAllButCondition("All but 1.5 of the sheep die. How many are left?"),
    null
  );
  assert.equal(parseAllButCondition("How many sheep are left?"), null);
});

test("rate condition: machines-widgets and cats-mice parse", () => {
  const machines = REASONING_EVAL_QUESTIONS.find(
    (x) => x.id === "machines-widgets"
  );
  assert.deepEqual(parseRateCondition(machines!.prompt), {
    units: 5,
    items: 5,
    minutes: 5,
    targetUnits: 100,
    targetItems: 100,
    unitNoun: "machines",
    itemNoun: "widgets",
    verb: "make",
  });
  const cats = REASONING_EVAL_QUESTIONS.find((x) => x.id === "cats-mice");
  assert.deepEqual(parseRateCondition(cats!.prompt), {
    units: 3,
    items: 3,
    minutes: 3,
    targetUnits: 100,
    targetItems: 100,
    unitNoun: "cats",
    itemNoun: "mice",
    verb: "catch",
  });
});

test("rate condition: a count-asking or mismatched question stays uncovered", () => {
  assert.equal(
    parseRateCondition(
      "If 5 machines make 5 widgets in 5 minutes, how many widgets do 100 machines make in 100 minutes?"
    ),
    null
  );
  const workRate = REASONING_EVAL_QUESTIONS.find(
    (x) => x.id === "work-rate"
  );
  assert.equal(parseRateCondition(workRate!.prompt), null);
});

// --- Identifier digits are not operands (live 2026-12-16) ------------------

test("classifier: the live GitHub README question is none, not compute", () => {
  // Live failure: "1212" inside the username was read as a 4-digit
  // operand, so a README question took the forced-Python compute
  // path and the connected GitHub tools never ran.
  assert.equal(
    classifyReasoningQuestion(
      "In my GitHub repo thiteswapnil1212-hue/ANVIX-AI, what does the README say ANVIX is? Use GitHub tools."
    ),
    "none"
  );
});

test("classifier: digits glued to names are not operands, standalone numbers still are", () => {
  assert.equal(
    classifyReasoningQuestion("What changed in repo user1234/project5678?"),
    "none"
  );
  assert.equal(
    classifyReasoningQuestion("Explain the gpt12345 model name"),
    "none"
  );
  // Standalone long operands keep the compute path.
  assert.equal(
    classifyReasoningQuestion("What is 987654321 x 123456789?"),
    "compute"
  );
  assert.equal(
    classifyReasoningQuestion("Rs10000 is invested at 10% for 2 years, total?"),
    "compute"
  );
  assert.equal(
    classifyReasoningQuestion("What is 10000 squared?"),
    "compute"
  );
});


test("classifier traps narrowed: poem, family, PR/issue numbers (M1)", () => {
  assert.equal(
    classifyReasoningQuestion(
      "Together we are stronger, more than ever — write a poem"
    ),
    "none"
  );
  assert.equal(
    classifyReasoningQuestion("My brother and sister each has a car"),
    "none"
  );
  assert.equal(classifyReasoningQuestion("PR #1234 summary please"), "none");
  assert.equal(
    classifyReasoningQuestion("Explain issue 12345 in my repo"),
    "none"
  );
  assert.equal(
    classifyReasoningQuestion("Verify the answer in my GitHub repo file"),
    "none"
  );
  // Real shapes still classify.
  assert.equal(
    classifyReasoningQuestion(
      "Ravi has 5 more than Sita. Together they have 25. How many does Ravi have?"
    ),
    "trap"
  );
  assert.equal(
    classifyReasoningQuestion("Verify the calculation 12345 * 6789"),
    "compute"
  );
});

test("env seams are ignored in production (kill-switch guard)", () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevDisable = process.env.ANVIX_DISABLE_GROQ;
  const prevForce = process.env.ANVIX_FORCE_QUOTA_UNHEALTHY;
  const prevR6 = process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP;
  try {
    (process.env as Record<string, string>).NODE_ENV = "production";
    process.env.ANVIX_DISABLE_GROQ = "1";
    process.env.ANVIX_FORCE_QUOTA_UNHEALTHY = "1";
    process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP = "1";
    assert.equal(isGroqDisabledForEval(), false);
    assert.equal(isQuotaUnhealthyForced(), false);
    assert.equal(isR6BufferedDeepDisabled(), false);
  } finally {
    if (prevNodeEnv === undefined)
      delete (process.env as Record<string, string>).NODE_ENV;
    else (process.env as Record<string, string>).NODE_ENV = prevNodeEnv;
    if (prevDisable === undefined) delete process.env.ANVIX_DISABLE_GROQ;
    else process.env.ANVIX_DISABLE_GROQ = prevDisable;
    if (prevForce === undefined)
      delete process.env.ANVIX_FORCE_QUOTA_UNHEALTHY;
    else process.env.ANVIX_FORCE_QUOTA_UNHEALTHY = prevForce;
    if (prevR6 === undefined)
      delete process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP;
    else process.env.ANVIX_DISABLE_R6_BUFFERED_DEEP = prevR6;
  }
});
