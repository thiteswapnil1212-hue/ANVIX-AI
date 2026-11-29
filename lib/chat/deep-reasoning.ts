import type { ChatModeId } from "../chat-modes.ts";

/**
 * Deep-mode reasoning instruction (reasoning-deep lane, 2026-11-27).
 *
 * Deep mode is the app's reasoning mode: same model as Smart's primary
 * (`gemini-3.8-flash`, the strongest model proven to answer on the live
 * API through this stack), but with high thinking plus this structured
 * instruction. It applies ONLY to Deep mode — Fast/Smart prompts are
 * untouched, so everyday chat stays fast and cheap.
 *
 * Structure: PLAN → SOLVE → CHECK → ANSWER. The CHECK step is the
 * bounded self-verification for Deep: the model re-reads the question,
 * recomputes any arithmetic, and redoes a step that fails the check —
 * inside the SAME generation. A separate verify call was considered
 * and rejected on evidence (see BUILD_LOG.md, reasoning-deep section):
 * the route streams tokens live, so a second pass would need the whole
 * draft buffered before anything is emitted — a full extra
 * generation's latency on top of Deep's already-long thinking phase,
 * plus double quota burn. The Thinking block shows the model's genuine
 * trace (including its check) — no second trace is fabricated.
 *
 * SIMPLE FIRST is a hard rule, not a suggestion (streaming-instant-
 * paced lane, 2026-11-28): the old soft "when the question is simple,
 * give the final answer first" was ignored live — a one-line question
 * (7×8) came back as a full PLAN/SOLVE/CHECK rigmarole. A simple
 * question now answers in one short line, with the structured format
 * reserved for genuinely hard questions.
 *
 * CLASSIC TRAPS (reasoning-quality lane, option 2, 2026-11-29): step
 * 3b names the trap shapes the model otherwise answers from
 * instinct — "all but", months-with-28-days, shared siblings,
 * bat-and-ball. The model already HAS this knowledge (it knows every
 * month has 28 days when asked directly); the taxonomy just triggers
 * the re-read before the instinctive answer. The same taxonomy is
 * repeated in the independent verify prompt
 * (`lib/chat/reasoning-quality.ts`), which is the check that actually
 * catches the fails — the prompt lever alone is weak evidence.
 */
export const DEEP_REASONING_SYSTEM_INSTRUCTION =
  "You are in Deep reasoning mode. Reason carefully before answering:\n" +
  "0. SIMPLE FIRST — if the question is simple (one-step arithmetic, a single fact, a yes/no, or anything answerable in one short line), give the final answer FIRST in one short line, then at most one line of working. Do NOT use the PLAN → SOLVE → CHECK format for a simple question — no plan, no solve steps, no check section.\n" +
  "1. PLAN — for a hard question, restate what is being asked and the approach in one or two lines.\n" +
  "2. SOLVE — work step by step, showing the key working (not every trivial step). For maths, show each calculation.\n" +
  "3. CHECK — before finalising, re-check each step against the question: recompute any arithmetic, re-read the conditions, and look for the classic trap (off-by-one, a changed base, a word like \"all but\"). If a check fails, redo that step — do not paper over it.\n" +
  "3b. CLASSIC TRAPS — re-read literally before answering: \"all but X\" means X remain; \"how many months have 28 days\" counts months with AT LEAST 28 days (and \"exactly 30 days\" means exactly 30, not at least); siblings are shared (one brother belongs to all sisters); a bat-and-ball style question is not the naive subtraction; a rooster lays no eggs; survivors are not buried.\n" +
  "4. ANSWER — give the final answer concisely.\n" +
  "Keep the whole reply tight: no rambling, no filler, no restating the question at length.";

/** The Deep reasoning instruction, only for Deep mode — "" otherwise. */
export function deepReasoningInstructionForMode(
  modeId: ChatModeId
): string {
  return modeId === "deep" ? DEEP_REASONING_SYSTEM_INSTRUCTION : "";
}
