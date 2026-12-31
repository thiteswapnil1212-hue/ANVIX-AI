/**
 * Reasoning eval scoring (reasoning-deep lane, 2026-11-27).
 *
 * Pure functions only — no network, no secrets. The live harness
 * (`scripts/reasoning-eval.ts`) signs in as a test user first and
 * then calls the public /api/chat endpoint, scoring each reply with
 * `scoreAnswer`.
 */

export type EvalMatch =
  | { kind: "number"; value: number; tolerance?: number }
  | { kind: "contains"; phrases: string[] };

export type EvalQuestion = {
  id: string;
  prompt: string;
  /** Human-readable expected answer, shown in reports. */
  expected: string;
  match: EvalMatch;
};

export type EvalScore = {
  pass: boolean;
  detail: string;
};

/** Markers the chat route emits when no answer was produced at all. */
const ENDPOINT_ERROR_MARKERS = [
  "[An error occurred while generating the response.]",
  "Failed to generate response. Please try again.",
  "[Response interrupted. Please try again.]",
];

/**
 * The model's final answer number: the LAST number in the reply.
 * Reasoning replies show working first ("150 km / 2 h") and the
 * answer last ("= 75 km/h"), so the last number is the verdict —
 * the first number would score the working, not the answer.
 */
/**
 * The model's final answer number as raw text: the LAST number in
 * the reply, commas stripped. Returned as a string (not a Number)
 * because big integers (987654321 x 123456789 ≈ 1.2e17) exceed float
 * precision — the vote in reasoning-quality.ts tallies these
 * strings, and `extractFinalNumber` below parses one for scoring.
 */
export function extractFinalNumberText(reply: string): string | null {
  // An explicit "Answer: N" wins wherever it sits (audit L9).
  const explicit = [...reply.matchAll(/\banswer\s*[:=]\s*(-?\d[\d,]*(?:\.\d+)?)/gi)];
  if (explicit.length > 0) {
    return explicit[explicit.length - 1][1].replace(/,/g, "");
  }
  const matches = [...reply.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)];
  if (matches.length === 0) return null;
  // Otherwise the last number, skipping trailing years and #ids in
  // prose ("…so 75 km/h, as of 2026" / "see PR #1234").
  for (let index = matches.length - 1; index >= 0; index--) {
    const match = matches[index];
    const value = match[0].replace(/,/g, "");
    const before = reply.slice(Math.max(0, (match.index ?? 0) - 12), match.index);
    if (/#\s*$/.test(before)) continue;
    if (
      index === matches.length - 1 &&
      matches.length > 1 &&
      /^\d{4}$/.test(value) &&
      Number(value) >= 1900 &&
      Number(value) <= 2099 &&
      /\b(in|of|as of|year|since|by)\s*$/i.test(before)
    ) {
      continue;
    }
    return value;
  }
  return matches[matches.length - 1][0].replace(/,/g, "");
}

export function extractFinalNumber(reply: string): number | null {
  const last = extractFinalNumberText(reply);
  if (last === null) return null;
  const value = Number(last);
  return Number.isFinite(value) ? value : null;
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

export function scoreAnswer(
  question: EvalQuestion,
  reply: string
): EvalScore {
  if (!reply || !reply.trim()) {
    return { pass: false, detail: "empty reply" };
  }

  for (const marker of ENDPOINT_ERROR_MARKERS) {
    if (reply.includes(marker)) {
      return { pass: false, detail: `endpoint error, no answer (${marker})` };
    }
  }

  if (question.match.kind === "number") {
    const got = extractFinalNumber(reply);
    if (got === null) {
      return { pass: false, detail: "no number in reply" };
    }
    const tolerance = question.match.tolerance ?? 0.01;
    const pass = Math.abs(got - question.match.value) <= tolerance;
    return {
      pass,
      detail: `expected ${question.match.value}, final number ${got}`,
    };
  }

  const normalized = normalizeText(reply);
  const missing = question.match.phrases.filter(
    (phrase) => !normalized.includes(normalizeText(phrase))
  );
  if (missing.length > 0) {
    return {
      pass: false,
      detail: `missing phrase(s): ${missing.join("; ")}`,
    };
  }
  return { pass: true, detail: "all expected phrases present" };
}
