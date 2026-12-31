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
 * verify-disagreement fallback. It is only the SHORT memory: a 429
 * means the 20/day 3.8-flash budget is spent until ~08:00 UTC, so
 * the LATCH below (2× 429s in 10 min) is the long memory — the 60 s
 * rule alone recovered after a minute and burned 8 s per attempt
 * against a dead quota.
 */
export const DEEP_QUOTA_COOLDOWN_MS = 60_000;

/** Two 429s inside this window arm the quota latch. */
export const DEEP_QUOTA_LATCH_WINDOW_MS = 10 * 60_000;

/** Daily quota reset hour (UTC) — ~13:30 IST. */
export const DEEP_QUOTA_RESET_HOUR_UTC = 8;

/** While latched, probe the primary once per N Deep requests. */
export const DEEP_QUOTA_PROBE_EVERY_N_REQUESTS = 10;

/** Next 08:00 UTC boundary strictly after `nowMs`. */
export function nextDeepQuotaResetMs(nowMs: number): number {
  const date = new Date(nowMs);
  const reset = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    DEEP_QUOTA_RESET_HOUR_UTC
  );
  return reset > nowMs
    ? reset
    : reset + 24 * 60 * 60_000;
}

/**
 * True when the Deep quota guard is latched unhealthy: some adjacent
 * pair of 429s fell inside the latch window, and the daily reset
 * after the second 429 of the LATEST such pair has not passed yet.
 * A single 429 never latches; the latch clears at the reset (or
 * earlier, when a probe attempt succeeds — the route clears the
 * history then, see `recordDeep429`'s caller).
 */
export function isDeepQuotaLatched(
  recent429s: readonly number[],
  nowMs: number
): boolean {
  const sorted = [...recent429s].sort((a, b) => a - b);
  let armedAtMs: number | null = null;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] <= DEEP_QUOTA_LATCH_WINDOW_MS) {
      armedAtMs = sorted[i];
    }
  }
  if (armedAtMs === null) return false;
  return nowMs < nextDeepQuotaResetMs(armedAtMs);
}

/**
 * Append a 429 timestamp to the history, keeping only the most
 * recent entries (a latch needs at most the latest pair; older
 * entries are dead weight once their reset has passed).
 */
export function recordDeep429(
  recent429s: readonly number[],
  nowMs: number
): number[] {
  return [...recent429s, nowMs].slice(-10);
}

/** True on every Nth request while latched — that request probes
 *  the primary instead of routing around it. The attempt itself
 *  tests recovery: a success clears the latch history, a 429
 *  re-arms it. */
export function shouldProbeDeepQuota(requestsWhileLatched: number): boolean {
  return (
    requestsWhileLatched > 0 &&
    requestsWhileLatched % DEEP_QUOTA_PROBE_EVERY_N_REQUESTS === 0
  );
}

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
// them) cannot be switched by any client request. Defence in depth
// (audit Lane F): in production the seams are ignored outright, so
// a stray env var on the deployment cannot disable a model leg.

function localSeamEnabled(name: string): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return process.env[name] === "1";
}

/** Local dev only: `ANVIX_DISABLE_GROQ=1` skips the Groq phase. */
export function isGroqDisabledForEval(): boolean {
  return localSeamEnabled("ANVIX_DISABLE_GROQ");
}

/** Local dev only: `ANVIX_FORCE_QUOTA_UNHEALTHY=1` trips the guard. */
export function isQuotaUnhealthyForced(): boolean {
  return localSeamEnabled("ANVIX_FORCE_QUOTA_UNHEALTHY");
}

/** A/B seam for the R6 buffered Deep fast path (P1-11):
 *  `ANVIX_DISABLE_R6_BUFFERED_DEEP=1` skips the buffered branch
 *  (`app/api/chat/route.ts`, `kind === "none"`) so the request
 *  falls through to the streaming fast path — the eval A/B runs
 *  the two arms against a local server with the flag off vs on.
 *  Unset (the default) keeps the current buffered behaviour
 *  until that A/B lands; never a request body field. */
export function isR6BufferedDeepDisabled(): boolean {
  return localSeamEnabled("ANVIX_DISABLE_R6_BUFFERED_DEEP");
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
  if (
    EACH_HAS_PATTERN.test(prompt) &&
    SIBLING_PATTERN.test(prompt) &&
    // Narrowed (audit M1): "my brother and sister each has a car"
    // is not the shared-sibling trap — require a counted group or
    // the classic each-daughter/son-has shape.
    (/\b\d+\s+(daughters|sons|sisters|brothers|children)\b/i.test(prompt) ||
      /\beach\s+(daughter|son|sister|brother)\s+has\b/i.test(prompt))
  ) {
    return "siblings";
  }
  if (BAT_BALL_PATTERN.test(prompt)) return "bat-ball";
  if (
    MORE_THAN_TOGETHER_PATTERN.test(prompt) &&
    /\bmore than\b/i.test(prompt) &&
    // Narrowed (audit M1): a poem with "together … more than" is
    // not a trap — the shape needs numbers and a total/cost frame.
    /\d/.test(prompt) &&
    /\b(cost|costs|total|have|has|together\s+(?:they|is|are|was|were)?\s*(?:have\s+)?\d|\d[^.?!]{0,20}\btogether)\b/i.test(
      prompt
    )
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
 *
 * Identifier-embedded runs are NOT operands (live 2026-12-16): the
 * GitHub username in "thiteswapnil1212-hue/ANVIX-AI" contains the
 * 4-digit run "1212", which classified a README question as
 * "compute" — the forced Python step ran, the connected GitHub
 * tools never did, and the answer was hallucinated. A run glued to
 * a word (3+ letters immediately before it, 2+ letters immediately
 * after it, or an underscore on either side) is part of a name —
 * username, repo, model, file — not a number to calculate with.
 * Short glued prefixes stay operands ("Rs10000" is money), and a
 * single trailing "x" stays a multiply sign ("10000x" / the
 * big-multiply pattern covers "987654321x123456789").
 */
function hasLongOperand(prompt: string): boolean {
  const runPattern = /[0-9][0-9_.,]*[0-9]|[0-9]/g;
  for (const match of prompt.matchAll(runPattern)) {
    const run = match[0];
    const digits = run.replace(/[^0-9]/g, "");
    if (digits.length < 4) continue;
    if (digits.length === 4) {
      const year = Number(digits);
      if (year >= 1900 && year <= 2099) continue;
    }
    const start = match.index;
    const end = start + run.length;
    const lettersBefore =
      prompt.slice(0, start).match(/[A-Za-z]+$/)?.[0].length ?? 0;
    const lettersAfter =
      prompt.slice(end).match(/^[A-Za-z]+/)?.[0].length ?? 0;
    if (lettersBefore >= 3 || lettersAfter >= 2) continue;
    if (prompt[start - 1] === "_" || prompt[end] === "_") continue;
    // PR / issue numbers are identifiers, not operands (audit M1):
    // "PR #1234 summary", "Explain issue 12345 in my repo".
    const before = prompt.slice(Math.max(0, start - 24), start);
    if (/(?:\bpr\b|\bpull request\b|\bissue\b|#)\s*#?\s*$/i.test(before)) {
      continue;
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
  // "Verify the answer in my GitHub repo file" / "exact text in
  // the README" is a tool question, not arithmetic (audit M1).
  const toolContext =
    /\b(github|repo|repository|readme|file|codebase)\b/i.test(prompt) &&
    !/\b(calculation|arithmetic|sum|product|multiply|divide|equation)\b/i.test(
      prompt
    );
  if (!toolContext && EXACTNESS_PATTERN.test(prompt) && /\d/.test(prompt)) {
    return true;
  }
  if (!toolContext && VERIFY_CALCULATION_PATTERN.test(prompt)) return true;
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

// --- Deterministic trap conditions (months-deterministic, 2026-11-29) ------

/**
 * Fixed month lengths — data, not a model answer. The deterministic
 * Python program counts from this table, and the answer composer
 * lists from it too, so the program and the answer cannot drift
 * apart. Standard (non-leap) year — the reading the questions use:
 * February has 28 days, so "exactly 28 days" is 1 and "at least 28
 * days" is 12.
 */
export const MONTH_LENGTHS: readonly (readonly [string, number])[] = [
  ["January", 31],
  ["February", 28],
  ["March", 31],
  ["April", 30],
  ["May", 31],
  ["June", 30],
  ["July", 31],
  ["August", 31],
  ["September", 30],
  ["October", 31],
  ["November", 30],
  ["December", 31],
];

export type MonthsCondition = {
  /** Day count in the question (28, 30, ...). */
  threshold: number;
  /** "at-least" counts months with >= threshold; "exactly" == threshold. */
  qualifier: "at-least" | "exactly";
};

/**
 * The months condition, parsed from the question's own words — never
 * from a model. "exactly 30 days" → exactly 30; "at least 28 days"
 * → at-least 28; bare "have 28 days" → at-least 28 (the taxonomy
 * rule: every month has a 28th day, so "have 28 days" means at
 * least). Returns null when the question is not a how-many-months
 * question or no day count is found.
 */
export function parseMonthsCondition(prompt: string): MonthsCondition | null {
  if (!HOW_MANY_MONTHS_PATTERN.test(prompt)) return null;
  const qualified = prompt.match(/\b(at least|exactly)\s+(\d+)\s+days?\b/i);
  if (qualified) {
    return {
      threshold: Number(qualified[2]),
      qualifier:
        qualified[1].toLowerCase() === "exactly" ? "exactly" : "at-least",
    };
  }
  const bare = prompt.match(/\b(\d+)\s+days?\b/i);
  if (!bare) return null;
  return { threshold: Number(bare[1]), qualifier: "at-least" };
}

export type SiblingsCondition = {
  /** Children named first ("3 daughters" / "5 sons"). */
  firstCount: number;
  firstKind: "daughters" | "sons";
  /** Shared siblings each of the first group has ("1 brother"). */
  secondCount: number;
  secondKind: "brother" | "sister";
};

/**
 * The shared-sibling condition, parsed from the question's own
 * words: "A man has 3 daughters. Each daughter has 1 brother." →
 * 3 daughters + 1 shared brother. The brother is counted ONCE, not
 * once per daughter — that is the trap, and the deterministic
 * program encodes it. Returns null when the sentence structure does
 * not match.
 */
export function parseSiblingsCondition(
  prompt: string
): SiblingsCondition | null {
  const first = prompt.match(/\b(\d+)\s+(daughters|sons)\b/i);
  const second = prompt.match(
    /\beach\s+(?:daughter|son)\s+has\s+(\d+)\s+(brother|sister)\b/i
  );
  if (!first || !second) return null;
  return {
    firstCount: Number(first[1]),
    firstKind: first[2].toLowerCase() as "daughters" | "sons",
    secondCount: Number(second[1]),
    secondKind: second[2].toLowerCase() as "brother" | "sister",
  };
}

export type AllButCondition = {
  /** How many remain ("all but 12 die" → 12 remain). */
  remain: number;
};

/**
 * The all-but condition, parsed from the question's own words: the
 * number right after "all but" IS the answer — "all but 12 die"
 * means 12 remain, whatever the starting count was. Returns null
 * when no whole count follows "all but" (a decimal count like
 * "all but 1.5" is not a count of things and stays on the model
 * path).
 */
export function parseAllButCondition(prompt: string): AllButCondition | null {
  const match = prompt.match(/\ball but\s+(\d+)(?!\.\d)\b/i);
  if (!match) return null;
  const remain = Number(match[1]);
  if (remain <= 0) return null;
  return { remain };
}

export type BatBallCondition = {
  /** Combined price ("Rs 110 together"). */
  total: number;
  /** How much more one item costs ("Rs 100 more"). */
  diff: number;
  /** Currency marker as written ("Rs"). */
  currency: string;
  /** The item the question asks the price of ("ball" / "pen"). */
  askedItem: string;
  /** True when the asked item is the cheaper one (named after "more than"). */
  askedIsCheaper: boolean;
  /**
   * Minor-unit scale for the amounts: 1 for whole amounts, 100 for
   * two-decimal amounts ($1.10). The deterministic program computes
   * in whole minor units (cents) so its printed number stays a
   * single integer, and the answer composer formats it back
   * (5 → $0.05).
   */
  minorUnit: number;
};

/**
 * Parse a currency amount ("1,100" / "1.10") into its value and its
 * minor-unit scale. More than 2 decimal places is not a currency
 * amount this shape covers — null, stays on the model path.
 */
function parseCurrencyAmount(
  raw: string
): { value: number; minorUnit: number } | null {
  const dot = raw.indexOf(".");
  const decimals = dot === -1 ? 0 : raw.length - dot - 1;
  if (decimals > 2) return null;
  const value = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, minorUnit: 10 ** decimals };
}

/**
 * The bat-and-ball condition, parsed from the question's own words:
 * "A bat and a ball cost Rs 110 together. The bat costs Rs 100
 * more than the ball. How much does the ball cost?" → total 110,
 * diff 100, asked item "ball" (the cheaper one). Decimal amounts
 * parse too ("$1.10 together ... $1.00 more" → total 1.1, diff 1,
 * minorUnit 100); the evenness check runs in whole minor units, so
 * a half-cent price stays uncovered exactly like an odd
 * (total ± diff) did for whole amounts. Returns null unless the
 * structure matches exactly and the price divides evenly.
 */
export function parseBatBallCondition(
  prompt: string
): BatBallCondition | null {
  const totalMatch = prompt.match(
    // No \b before the currency: "$" is a non-word char, so there
    // is no word boundary between a space and "$" — \b(Rs|\$) could
    // only ever match "Rs", and every "$" amount silently failed
    // the total match. A start-or-whitespace anchor matches both.
    /(?:^|\s)(Rs|\$)\s*([\d,]+(?:\.\d+)?)\s+together\b/i
  );
  const diffMatch = prompt.match(
    /\b(\w+)\s+costs?\s+(Rs|\$)\s*([\d,]+(?:\.\d+)?)\s+more than the\s+(\w+)\b/i
  );
  const askedMatch = prompt.match(/\bhow much does the\s+(\w+)\s+cost\b/i);
  if (!totalMatch || !diffMatch || !askedMatch) return null;
  const currency = totalMatch[1];
  if (diffMatch[2] !== currency) return null;
  const totalAmount = parseCurrencyAmount(totalMatch[2]);
  const diffAmount = parseCurrencyAmount(diffMatch[3]);
  if (!totalAmount || !diffAmount) return null;
  const total = totalAmount.value;
  const diff = diffAmount.value;
  // The program computes in the finer of the two scales (100 when
  // either amount has decimals), so both amounts are whole minor
  // units at that scale.
  const minorUnit = Math.max(totalAmount.minorUnit, diffAmount.minorUnit);
  const cheaperItem = diffMatch[4].toLowerCase();
  const expensiveItem = diffMatch[1].toLowerCase();
  const askedItem = askedMatch[1].toLowerCase();
  if (total <= 0 || diff <= 0 || total <= diff) return null;
  if (askedItem !== cheaperItem && askedItem !== expensiveItem) {
    return null;
  }
  const askedIsCheaper = askedItem === cheaperItem;
  // Evenness in whole minor units: a half-cent price is not covered,
  // the same rule the old odd-(total ± diff) check enforced for
  // whole amounts.
  const totalMinor = Math.round(total * minorUnit);
  const diffMinor = Math.round(diff * minorUnit);
  const numeratorMinor = askedIsCheaper
    ? totalMinor - diffMinor
    : totalMinor + diffMinor;
  if (numeratorMinor % 2 !== 0) return null;
  return { total, diff, currency, askedItem, askedIsCheaper, minorUnit };
}

export type RateCondition = {
  units: number;
  items: number;
  minutes: number;
  targetUnits: number;
  targetItems: number;
  unitNoun: string;
  itemNoun: string;
  /** Verb shared by setup and question ("make" / "catch"). */
  verb: string;
};

/**
 * The repeated-number rate condition, parsed from the question's own
 * words: "If 5 machines make 5 widgets in 5 minutes, how many
 * minutes do 100 machines take to make 100 widgets?" Only the
 * "how many minutes" asking form is covered — a question asking for
 * a count instead ("how many widgets...") is a different computation
 * and stays on the model path. Nouns and verb must match between
 * the setup and the question, or it is not this shape.
 */
export function parseRateCondition(prompt: string): RateCondition | null {
  const setup = prompt.match(
    /\bif\s+(\d+)\s+(\w+)\s+(make|catch|take|produce|build)\s+(\d+)\s+(\w+)\s+in\s+(\d+)\s+minutes?\b/i
  );
  const target = prompt.match(
    /\bhow many minutes do\s+(\d+)\s+(\w+)\s+take to\s+(make|catch|take|produce|build)\s+(\d+)\s+(\w+)\b/i
  );
  if (!setup || !target) return null;
  if (
    setup[2].toLowerCase() !== target[2].toLowerCase() ||
    setup[5].toLowerCase() !== target[5].toLowerCase() ||
    setup[3].toLowerCase() !== target[3].toLowerCase()
  ) {
    return null;
  }
  const units = Number(setup[1]);
  const items = Number(setup[4]);
  const minutes = Number(setup[6]);
  const targetUnits = Number(target[1]);
  const targetItems = Number(target[4]);
  if (
    units <= 0 ||
    items <= 0 ||
    minutes <= 0 ||
    targetUnits <= 0 ||
    targetItems <= 0
  ) {
    return null;
  }
  return {
    units,
    items,
    minutes,
    targetUnits,
    targetItems,
    unitNoun: setup[2].toLowerCase(),
    itemNoun: setup[5].toLowerCase(),
    verb: setup[3].toLowerCase(),
  };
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
