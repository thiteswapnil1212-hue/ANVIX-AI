import test from "node:test";
import assert from "node:assert/strict";

import {
  DEEP_REASONING_SYSTEM_INSTRUCTION,
  deepReasoningInstructionForMode,
} from "./deep-reasoning.ts";

test("Deep mode gets the structured reasoning instruction", () => {
  const instruction = deepReasoningInstructionForMode("deep");
  assert.equal(instruction, DEEP_REASONING_SYSTEM_INSTRUCTION);
  assert.ok(instruction.length > 0);
});

test("the Deep instruction has plan, solve, check, and answer steps", () => {
  const instruction = DEEP_REASONING_SYSTEM_INSTRUCTION;
  assert.match(instruction, /PLAN/);
  assert.match(instruction, /SOLVE/);
  // CHECK is the bounded self-verification step: re-check the working
  // before finalising, redo a step that fails — inside this generation.
  assert.match(instruction, /CHECK/);
  assert.match(instruction, /re-check each step/);
  assert.match(instruction, /recompute any arithmetic/);
  assert.match(instruction, /redo that step/);
  assert.match(instruction, /ANSWER/);
});

test("the Deep instruction says to keep the reply tight", () => {
  assert.match(DEEP_REASONING_SYSTEM_INSTRUCTION, /no rambling/);
  // Simple questions: final answer first, then the working.
  assert.match(
    DEEP_REASONING_SYSTEM_INSTRUCTION,
    /final answer FIRST/
  );
});

test("simple questions get a hard answer-first rule, not a suggestion", () => {
  const instruction = DEEP_REASONING_SYSTEM_INSTRUCTION;
  // SIMPLE FIRST is step 0 and a prohibition, not a "when simple"
  // aside: the soft version was ignored live (7×8 came back as a
  // full PLAN/SOLVE/CHECK rigmarole).
  assert.match(instruction, /SIMPLE FIRST/);
  assert.match(
    instruction,
    /Do NOT use the PLAN → SOLVE → CHECK format for a simple question/
  );
  assert.match(instruction, /at most one line of working/);
  // The structured format is still there for hard questions.
  assert.match(instruction, /for a hard question, restate/);
});

test("the Deep instruction names the classic traps (option 2)", () => {
  const instruction = DEEP_REASONING_SYSTEM_INSTRUCTION;
  // Trap taxonomy, step 3b: re-read literally, all-but, months,
  // shared siblings, bat-and-ball. The model already has this
  // knowledge — the taxonomy triggers the re-read before the
  // instinctive answer.
  assert.match(instruction, /CLASSIC TRAPS/);
  assert.match(instruction, /re-read literally/);
  assert.match(instruction, /"all but X" means X remain/);
  assert.match(instruction, /AT LEAST 28 days/);
  assert.match(instruction, /exactly 30 days/);
  assert.match(instruction, /siblings are shared/);
  assert.match(instruction, /not the naive subtraction/);
});

test("Fast and Smart modes get no reasoning instruction", () => {
  assert.equal(deepReasoningInstructionForMode("fast"), "");
  assert.equal(deepReasoningInstructionForMode("smart"), "");
});
