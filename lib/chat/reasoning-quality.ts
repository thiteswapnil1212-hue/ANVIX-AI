/**
 * Reasoning-quality layering (2026-11-29, options 1/4/5) — pure logic.
 *
 * One classifier runs first for every Deep text-only request with a
 * Groq key: `compute` | `trap` | `none`. The route layers the three
 * options onto it (see BUILD_LOG.md, reasoning-quality section):
 * compute → loop-first when the quota guard is healthy, Groq vote +
 * verify when it is not; trap → Groq single attempt, buffered, with
 * an independent verify; none → the current fast path untouched.
 *
 * The classifier is DELIBERATELY narrower than the loop planner's
 * trigger list in `agentic-loop.ts`: the planner asks "does this
 * need tool help", this asks "is a check clearly warranted". A
 * borderline word problem (train-avg-speed: two small legs, one
 * average) stays on the fast path — it must still answer in ~2 s
 * with no check narration. Only hard arithmetic (long operands,
 * powers, percentage chains, explicit exactness) is `compute`, and
 * only recognised trap shapes are `trap`.
 *
 * No network, no secrets, no model calls here — the route owns all
 * of that. Everything in this module is unit-testable.
 */

import { extractFinalNumberText } from "./reasoning-eval.ts";

export type ReasoningQuestionClass = "compute" | "trap" | "none";

/** Thinking-block narration for a trigger-question check. */
export const REASONING_CHECK_NARRATION = "Double-checking the answer…";

/**
 * Quota-guard window: the Deep primary is "healthy" when it has not
 * 429'd within this window. Mirrors the route's model-health
 * cooldown (`MODEL_429_COOLDOWN_MS`, 60 s) — the same 429-learning
 * pattern, consulted at loop-first entry and at every
 * verify-disagreement fallback. A 429 means the 20/day 3.8-flash
 * budget is spent until ~08:00 UTC, so any recent 429 is treated
 * as "unhealthy" even though the window is short: the guard only
 * ever needs to catch a 429 that already happened.
 */
export const DEEP_QUOTA_COOLDOWN_MS = 60_000;

/** True when the Deep primary has not 429'd recently. */
export function isDeepQuotaHealthy(
  last429AtMs: number | undefined,
  nowMs: number
): boolean {
  if (last429AtMs === undefined) return true;
  return nowMs - last429AtMs > DEEP_QUOTA_COOLDOWN_MS;
}

// --- Local-only test seams (env vars, never a request body field) -----
// These exist so the quota-unhealthy branch and the Gemini path can
// be exercised against a LOCAL dev server. They are read from the
// server's own environment, so a deployed server (which never sets
// them) cannot be switched by any client request.

/** Local dev only: `ANVIX_DISABLE_GROQ=1` skips the Groq phase. */
export function isGroqDisabledForEval(): boolean {
  return process.env.ANVIX_DISABLE_GROQ === "1";
}

/** Local dev only: `ANVIX_FORCE_QUOTA_UNHEALTHY=1` trips the guard. */
export function isQuotaUnhealthyForced(): boolean {
  return process.env.ANVIX_FORCE_QUOTA_UNHEALTHY === "1";
}

// --- Classifier ----------------------------------------------------------

const ALL_BUT_PATTERN = /\ball but\b/i;
const HOW_MANY_MONTHS_PATTERN = /\bhow many months\b/i;
const EACH_HAS_PATTERN = /\beach\b[^.?!]{0,40}\bhas\b/i;
const SIBLING_PATTERN =
  /\b(brother|sister)\b/i;
const BAT_BALL_PATTERN =
  /\bbat and (a )?ball\b/i;
const MORE_THAN_TOGETHER_PATTERN =
  /\btogether\b/i;
const MOSES_PATTERN = /\bmoses\b/i;
const ROOSTER_PATTERN = /\brooster\b/i;
const SURVIVORS_BURIED_PATTERN =
  /\bsurvivors?\b[^.?!]{0,20}\bburied\b/i;
const APPLES_TAKE_PATTERN =
  /\bif you have \d+ \w+ and (you )?take \d+/i;

/**
 * The classic rate trap: "If 5 machines make 5 widgets in 5
 * minutes" / "If 3 cats catch 3 mice in 3 minutes". The shape is
 * three EQUAL numbers (N do N in N) — that is what makes the naive
 * scaling wrong. A work-rate question with different numbers
 * (12 workers, 10 days → 15 workers) is NOT this shape and stays
 * `none`.
 */
function isRepeatedNumberRateTrap(prompt: string): boolean {
  const match = prompt.match(
    /\bif\s+(\d+)\s+\w+\s+(?:make|catch|take|produce|build|do)\s+(\d+)\s+\w+\s+in\s+(\d+)\b/i
  );
  if (!match) return false;
  return match[1] === match[2] && match[2] === match[3];
}

/**
 * Which classic trap shape a question matches, or null. The order
 * mirrors the classifier's checks (first match wins) — a question
 * matching two shapes is classified by the first. The loop's forced
 * trap step (months-verify-v2) switches on this: only shapes a
 * deterministic enumeration can settle get a step. Single source
 * of truth for the trap shapes — the classifier and the loop step
 * builder both read it, so they cannot drift apart.
 */
export type TrapShape =
  | "all-but"
  | "months"
  | "siblings"
  | "bat-ball"
  | "more-than-together"
  | "moses"
  | "rooster"
  | "survivors"
  | "apples"
  | "rate";

export function trapShape(prompt: string): TrapShape | null {
  if (ALL_BUT_PATTERN.test(prompt)) return "all-but";
  if (HOW_MANY_MONTHS_PATTERN.test(prompt)) return "months";
  if (EACH_HAS_PATTERN.test(prompt) && SIBLING_PATTERN.test(prompt)) {
    return "siblings";
  }
  if (BAT_BALL_PATTERN.test(prompt)) return "bat-ball";
  if (
    MORE_THAN_TOGETHER_PATTERN.test(prompt) &&
    /\bmore than\b/i.test(prompt)
  ) {
    return "more-than-together";
  }
  if (MOSES_PATTERN.test(prompt)) return "moses";
  if (ROOSTER_PATTERN.test(prompt)) return "rooster";
  if (SURVIVORS_BURIED_PATTERN.test(prompt)) return "survivors";
  if (APPLES_TAKE_PATTERN.test(prompt)) return "apples";
  if (isRepeatedNumberRateTrap(prompt)) return "rate";
  return null;
}

function isTrapQuestion(prompt: string): boolean {
  return trapShape(prompt) !== null;
}

/**
 * Digit runs of 4+ digits, years (1900–2099) excluded — a year is
 * not an operand. Separators stripped ("987,654,321" -> 9 digits).
 */
function hasLongOperand(prompt: string): boolean {
  const runs = prompt.match(/[0-9][0-9_.,]*[0-9]|[0-9]/g) ?? [];
  for (const run of runs) {
    const digits = run.replace(/[^0-9]/g, "");
    if (digits.length < 4) continue;
    if (digits.length === 4) {
      const year = Number(digits);
      if (year >= 1900 && year <= 2099) continue;
    }
    return true;
  }
  return false;
}

const POWER_PATTERN =
  /\b(power|factorial|combination|permutation|squared|cubed)\b|\^|\*\*/i;
const BIG_MULTIPLY_PATTERN =
  /\d{3,}\s*(?:x|×|\*|times|multiplied by|divided by)\s*\d{3,}/i;
const EXACTNESS_PATTERN =
  /\bexact\b/i;
const VERIFY_CALCULATION_PATTERN =
  /\b(verify|check)\b[^.?!]{0,30}\b(calculation|answer|result)\b/i;

function isComputeQuestion(prompt: string): boolean {
  if (hasLongOperand(prompt)) return true;
  if (POWER_PATTERN.test(prompt)) return true;
  if (BIG_MULTIPLY_PATTERN.test(prompt)) return true;
  // Two percentage operations = a chain (20% off, then 10% off).
  // One "%" (a profit percentage, a single rate) is not a chain.
  const percentCount = (prompt.match(/%/g) ?? []).length;
  if (percentCount >= 2) return true;
  if (EXACTNESS_PATTERN.test(prompt) && /\d/.test(prompt)) return true;
  if (VERIFY_CALCULATION_PATTERN.test(prompt)) return true;
  return false;
}

/**
 * `trap` is checked FIRST: a question matching both (bat-and-ball
 * has numbers) is a trap, never a vote — the plan's own evidence
 * says the modal answer IS the trap answer, so voting would
 * entrench it.
 */
export function classifyReasoningQuestion(
  prompt: string
): ReasoningQuestionClass {
  if (isTrapQuestion(prompt)) return "trap";
  if (isComputeQuestion(prompt)) return "compute";
  return "none";
}

// --- Self-consistency vote (option 5, compute only) -----------------------

export type VoteResult = {
  /** Majority final number (raw digits, commas stripped), or null. */
  value: string | null;
  /** Votes for the winning value (0 when no majority). */
  votes: number;
  /** Samples that produced a number at all. */
  total: number;
};

/**
 * Majority over the samples' final numbers. With n=3 a majority is
 * a value appearing at least twice; all-different (or a 1–1 split
 * with one failed sample) is NO majority — the caller falls back to
 * single-attempt + verify. Comparison is on the raw digit strings:
 * big integers (987654321 x 123456789 ≈ 1.2e17) exceed float
 * precision, so Number equality would be meaningless.
 */
export function majorityVoteFinalNumber(
  sampleTexts: (string | null)[]
): VoteResult {
  const counts = new Map<string, number>();
  let total = 0;
  for (const text of sampleTexts) {
    if (text === null) continue;
    const value = extractFinalNumberText(text);
    if (value === null) continue;
    total += 1;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  if (best !== null && bestCount >= 2 && bestCount > total / 2) {
    return { value: best, votes: bestCount, total };
  }
  return { value: null, votes: 0, total };
}

/**
 * Do two final-number strings agree? Integer strings compare
 * exactly; decimals compare within the eval scorer's tolerance
 * (0.01) — a re-derivation that rounds differently is still an
 * agreement.
 */
export function numbersAgree(a: string, b: string): boolean {
  const cleanA = a.replace(/,/g, "").trim();
  const cleanB = b.replace(/,/g, "").trim();
  if (/^-?\d+$/.test(cleanA) && /^-?\d+$/.test(cleanB)) {
    return cleanA === cleanB;
  }
  const numA = Number(cleanA);
  const numB = Number(cleanB);
  if (!Number.isFinite(numA) || !Number.isFinite(numB)) return false;
  return Math.abs(numA - numB) <= 0.01;
}

// --- Verify-model order (months-verify-fix, 2026-11-29) --------------

/**
 * The order the verify should try the chain in, given the model
 * that produced the candidate. The verify must NOT prefer the
 * candidate's own model: a model verifying its own answer shares
 * the candidate's failure mode — months-28-days live passed only
 * 1 time in 3 (2 in 6 after three more probes), with GPT-OSS 120B
 * verifying GPT-OSS 120B and agreeing with 28. The order starts
 * with the first chain model DIFFERENT from the candidate, then
 * the rest in chain order; the candidate's own model stays last
 * as a fallback if the different model fails to answer at all.
 * A candidate outside the chain (or a one-model chain) returns
 * the chain unchanged. Pure and unit-tested; the route passes the
 * first entry as the verify's preferred model. Trap only — the
 * compute path keeps its existing order (out of scope).
 */
export function verifyModelOrder<T>(
  candidateModel: T,
  chain: readonly T[]
): T[] {
  return [
    ...chain.filter((model) => model !== candidateModel),
    ...chain.filter((model) => model === candidateModel),
  ];
}

/**
 * The two models the trap verify should use (months-verify-v2):
 * the first two entries of verifyModelOrder — both different from
 * the candidate while the chain allows it. A one-model chain
 * returns the same model twice (the second call is then a repeat,
 * not an independent check) — documented, not hidden. The route
 * runs both in parallel and applies the strict rule below.
 */
export function verifyModelPair<T>(
  candidateModel: T,
  chain: readonly T[]
): [T, T] {
  const order = verifyModelOrder(candidateModel, chain);
  return [order[0], order[1] ?? order[0]];
}

/**
 * First verifier that number-disagrees with the candidate, or null
 * when none does. A verifier that produced no number (failed call,
 * or a reply with no number) ABSTAINS — it found no contradiction,
 * so it never counts as a disagreement (same rule as the single
 * verify). A null candidate number also means agreement: with no
 * candidate number there is nothing to contradict. The route uses
 * the index to pick the disagreeing verifier's text for the
 * guard-unhealthy emit path. Strict rule, recorded in BUILD_LOG:
 * EITHER verifier disagreeing falls through to the loop — with
 * the loop now settling computable traps deterministically, a
 * false disagreement costs a loop run, not a wrong answer.
 */
export function firstDisagreeingVerifyIndex(
  candidateNumber: string | null,
  verifierNumbers: (string | null)[]
): number | null {
  if (candidateNumber === null) return null;
  for (let index = 0; index < verifierNumbers.length; index++) {
    const verifyNumber = verifierNumbers[index];
    if (verifyNumber === null) continue;
    if (!numbersAgree(candidateNumber, verifyNumber)) return index;
  }
  return null;
}

// --- Independent verify prompt (option 1) ---------------------------------

const TRAP_TAXONOMY_REMINDER =
  "Re-read the question literally before solving — classic traps: " +
  '"all but X" means X remain; "how many months have 28 days" counts ' +
  "months with AT LEAST 28 days; siblings are shared (one brother " +
  "belongs to all sisters); a bat-and-ball style question is NOT the " +
  "naive subtraction; a rooster lays no eggs; Moses took no animals " +
  "on the ark (that was Noah); survivors are not buried.";

/**
 * Trap verify: restate + enumerate BEFORE counting. The old prompt
 * ("at most one line of working") let the verifier pattern-complete
 * to the instinctive answer even though the taxonomy named the rule
 * — months-28-days passed only 1 time in 3 live (2 in 6 after three
 * more probes). Forcing the enumeration (list the twelve months with
 * their day counts, name each child, list what remains) makes the
 * count come from the cases, not from the first instinct. The final
 * number is still LAST, on its own line, so extractFinalNumberText
 * and the guard-unhealthy emit path keep working.
 */
const TRAP_VERIFY_STEPS =
  "First, restate the question's key condition in your own words — " +
  "watch for words like 'at least', 'exactly', 'all but', 'each', " +
  "'how many'.\n\n" +
  "Then ENUMERATE the cases one by one before counting: for a " +
  "months question, list all twelve months and how many days each " +
  "has; for a shared-sibling question, name each child; for an " +
  "'all but' question, list what remains. Count from your " +
  "enumeration — do not jump straight to a number.";

/**
 * The independent re-derivation prompt. It is a FRESH solve: the
 * previous answer is never shown, so a model that fell for the trap
 * cannot anchor on it. The reply must end with the final number —
 * the route compares it with the candidate's final number, and when
 * the two disagree with an unhealthy guard the verify text itself
 * is emitted as the answer, so it must read as a short answer, not
 * a bare digit. The trap branch forces a restatement + enumeration
 * before the number (see TRAP_VERIFY_STEPS); the compute branch
 * keeps the one-line working (unchanged — out of scope).
 */
export function buildVerifyPrompt(
  prompt: string,
  kind: "compute" | "trap"
): string {
  if (kind === "trap") {
    return (
      "Solve this question from scratch, independently. Do not look at " +
      "any previous answer — solve it fresh.\n\n" +
      `Question: ${prompt}\n\n${TRAP_VERIFY_STEPS}\n\n${TRAP_TAXONOMY_REMINDER}\n\n` +
      "Give a short answer: your restatement, then the enumeration, " +
      "then the final number LAST, on its own line."
    );
  }
  return (
    "Solve this question from scratch, independently. Do not look at " +
    "any previous answer — solve it fresh.\n\n" +
    `Question: ${prompt}\n\nRecompute the arithmetic carefully from scratch, step by step — do not trust a remembered result.\n\n` +
    "Give a short answer: at most one line of working, then the final " +
    "number LAST, on its own line."
  );
}
