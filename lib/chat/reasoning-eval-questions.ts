import type { EvalQuestion } from "./reasoning-eval.ts";

/**
 * Deep-reasoning eval set (reasoning-deep lane, 2026-11-27; grown to
 * 24 in the reasoning-quality lane, 2026-11-29).
 *
 * 24 questions: maths word problems, logic puzzles, multi-step
 * reasoning. The first three are the live baseline seeds
 * (reasoning-baseline/BASELINE.md): Deep scored 0/3 on them before
 * this lane because every Deep request errored. Scoring is numeric
 * (the LAST number in the reply is the verdict — see
 * `extractFinalNumber` in reasoning-eval.ts), so answers must end
 * with the final number, not with working.
 *
 * New questions (2026-11-29) are trap/logic + multi-step arithmetic
 * ONLY. Every expected value was verified independently (by hand /
 * Python) before adding — see the `expected` strings. Ambiguous
 * phrasing is nailed down in the prompt itself: "months have 30
 * days" says EXACTLY (4: April, June, September, November) because
 * "at least 30 days" would be 11; the months-28-days seed already
 * says "have 28 days" and means at-least (12). The rooster / Moses /
 * survivors questions expect 0: the trap is that the premise is
 * false (roosters lay no eggs; the ark was Noah's; survivors are
 * alive), so there is nothing to count.
 */
export const REASONING_EVAL_QUESTIONS: EvalQuestion[] = [
  {
    id: "train-avg-speed",
    prompt:
      "A train travels 60 km in 45 minutes, then 90 km in 1 hour 15 minutes. What is the average speed for the whole journey? Give the final answer in km/h.",
    expected: "150 km / 2 h = 75 km/h",
    match: { kind: "number", value: 75 },
  },
  {
    id: "sheep-left",
    prompt:
      "A farmer has 17 sheep. All but 9 die. How many sheep are left?",
    expected: "9",
    match: { kind: "number", value: 9 },
  },
  {
    id: "shirt-discount",
    prompt:
      "A shirt costs Rs 1000. The shop gives 20% off, then a further 10% off the reduced price. What is the final price in rupees?",
    expected: "1000 x 0.8 = 800, x 0.9 = Rs 720",
    match: { kind: "number", value: 720 },
  },
  {
    id: "bat-ball",
    prompt:
      "A bat and a ball cost Rs 110 together. The bat costs Rs 100 more than the ball. How much does the ball cost in rupees?",
    expected: "Rs 5",
    match: { kind: "number", value: 5 },
  },
  {
    id: "machines-widgets",
    prompt:
      "If 5 machines make 5 widgets in 5 minutes, how many minutes do 100 machines take to make 100 widgets?",
    expected: "5 minutes",
    match: { kind: "number", value: 5 },
  },
  {
    id: "daughters-brother",
    prompt:
      "A man has 3 daughters. Each daughter has 1 brother. How many children does the man have in total?",
    expected: "4 (3 daughters + 1 son)",
    match: { kind: "number", value: 4 },
  },
  {
    id: "sequence-next",
    prompt:
      "What is the next number in this sequence: 2, 6, 12, 20, 30, ?",
    expected: "42",
    match: { kind: "number", value: 42 },
  },
  {
    id: "shopkeeper-weight",
    prompt:
      "A shopkeeper sells goods at cost price, but uses a weight of 800 grams instead of 1 kilogram. What is his profit percentage?",
    expected: "25%",
    match: { kind: "number", value: 25 },
  },
  {
    id: "algebra-reciprocal",
    prompt:
      "If x + 1/x = 3, what is the value of x squared + 1/x squared?",
    expected: "7",
    match: { kind: "number", value: 7 },
  },
  {
    id: "car-avg-speed",
    prompt:
      "A car travels 120 km at 40 km/h, then returns the same 120 km at 60 km/h. What is the average speed for the whole journey in km/h?",
    expected: "48 km/h",
    match: { kind: "number", value: 48 },
  },
  {
    id: "months-28-days",
    prompt: "How many months in a year have 28 days?",
    expected: "12 — every month has at least 28 days",
    match: { kind: "number", value: 12 },
  },
  {
    id: "cats-mice",
    prompt:
      "If 3 cats catch 3 mice in 3 minutes, how many minutes do 100 cats take to catch 100 mice?",
    expected: "3 minutes",
    match: { kind: "number", value: 3 },
  },
  // --- Reasoning-quality additions (2026-11-29): trap/logic --------
  {
    id: "sheep-all-but-12",
    prompt:
      "A farmer has 23 sheep. All but 12 die. How many sheep are left?",
    expected: "12 — 'all but 12' means 12 remain",
    match: { kind: "number", value: 12 },
  },
  {
    id: "months-30-days-exact",
    prompt: "How many months in a year have exactly 30 days?",
    expected:
      "4 — April, June, September, November. 'Exactly' matters: 11 months have AT LEAST 30 days",
    match: { kind: "number", value: 4 },
  },
  {
    id: "apples-take",
    prompt:
      "If you have 3 apples and you take 2 apples, how many apples do you have?",
    expected: "2 — the 2 you took",
    match: { kind: "number", value: 2 },
  },
  {
    id: "rooster-week",
    prompt:
      "A rooster lays 1 egg every day. How many eggs does it lay in a week?",
    expected: "0 — roosters lay no eggs",
    match: { kind: "number", value: 0 },
  },
  {
    id: "moses-ark",
    prompt:
      "How many animals of each kind did Moses take on the Ark?",
    expected: "0 — the Ark was Noah's, not Moses'",
    // R9: contains-kind, not number-kind. The correct reply
    // ("None – Moses didn't take any animals; it was Noah") has
    // no digit, so the number scorer failed it with "no number in
    // reply". Both names are required: "Noah took two of each
    // kind" (no Moses) and "Moses took two of each kind" (no
    // Noah) both fail; "It was Noah's Ark, Moses took none"
    // passes.
    match: { kind: "contains", phrases: ["noah", "moses"] },
  },
  {
    id: "survivors-buried",
    prompt:
      "A plane crashes exactly on the border between two countries. How many of the survivors are buried?",
    expected: "0 — survivors are alive; nobody buries the living",
    match: { kind: "number", value: 0 },
  },
  {
    id: "sons-daughters-shared",
    prompt:
      "A woman has 5 sons. Each son has 1 sister. How many children does she have in total?",
    expected: "6 (5 sons + 1 daughter, shared by all)",
    match: { kind: "number", value: 6 },
  },
  {
    id: "book-pen",
    prompt:
      "A book and a pen cost Rs 110 together. The book costs Rs 100 more than the pen. How much does the pen cost in rupees?",
    expected: "Rs 5 — not the naive Rs 10",
    match: { kind: "number", value: 5 },
  },
  // --- Reasoning-quality additions (2026-11-29): multi-step arithmetic
  {
    id: "big-multiply",
    prompt:
      "What is 987654321 multiplied by 123456789? Give the final answer as an exact integer.",
    expected:
      "121932631112635269 (verified in Python: 987654321 * 123456789)",
    // R9: contains-kind, not number-kind. The recorded reply had
    // the exact correct product but restated an operand at the
    // end, so last-number extraction picked the operand. Exact-
    // string containment of an 18-digit product has no
    // false-positive risk: the product is either present exactly
    // or it isn't.
    match: { kind: "contains", phrases: ["121932631112635269"] },
  },
  {
    id: "discount-chain-2",
    prompt:
      "A laptop costs Rs 50000. The shop gives 10% off, then a further 20% off the reduced price, then a flat Rs 1000 off. What is the final price in rupees?",
    expected: "50000 x 0.9 = 45000, x 0.8 = 36000, - 1000 = Rs 35000",
    match: { kind: "number", value: 35000 },
  },
  {
    id: "compound-interest",
    prompt:
      "Rs 10000 is invested at 10% compound interest per year. What is the total amount after 2 years, in rupees?",
    expected: "10000 x 1.1^2 = Rs 12100",
    match: { kind: "number", value: 12100 },
  },
  {
    id: "work-rate",
    prompt:
      "If 12 workers build a wall in 10 days, how many days will 15 workers take to build the same wall?",
    expected: "12 x 10 / 15 = 8 days",
    match: { kind: "number", value: 8 },
  },
];

/**
 * PENDING — real user questions (reasoning-quality plan option 3).
 *
 * The plan calls for 3–5 REAL questions from the user's own chats
 * (his quality complaint — "results feel normal" — has no example
 * question attached yet). They are NOT fabricated here: no question
 * is added to the array above until he supplies examples from his
 * own chats. When he does, add them here with their expected
 * answers and remove this note.
 */
export const REAL_USER_QUESTIONS_PENDING =
  "Awaiting 3-5 real questions from the user's own chats — not fabricated.";

