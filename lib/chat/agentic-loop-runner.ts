import type { GroundingSource } from "../gemini/grounding.ts";
import {
  looksLikeGitHubQuestion,
  type McpServerId,
} from "../mcp/registry.ts";
import {
  formatCodeExecutionFinding,
  isCodeExecutionOk,
  type CodeExecutionExtract,
} from "../gemini/code-execution.ts";
import {
  AGENTIC_LOOP_BUDGET_MS,
  AGENTIC_LOOP_MAX_STEPS,
  AGENTIC_LOOP_STEP_TIMEOUT_MS,
  LOOP_FINDING_CAP,
  buildLoopBrief,
  capLoopFinding,
  remainingLoopBudgetMs,
  truncateWithMarker,
  verifyMcpFinding,
  buildComputeStepPrompt,
  buildPlanPrompt,
  buildSearchStepPrompt,
  buildVerifyPrompt,
  parseLoopPlan,
  parseVerifyResult,
  planThinkingText,
  stepThinkingText,
  verifyComputeFinding,
  verifyThinkingText,
  type LoopPlan,
  type LoopStep,
  type LoopStepResult,
} from "./agentic-loop.ts";

/**
 * Agentic-loop runner (Wave 4 v1) — orchestration only.
 *
 * The runner never touches the Gemini SDK: it calls the injected
 * `generate` (the chat route's adapter, which builds the model with
 * Flash-Lite + `low` thinking + capped outputs and extracts text,
 * grounding sources, and code-execution results from the raw
 * response). That keeps this file unit-testable with a fake
 * `generate` and keeps every provider detail in the route.
 *
 * Failure semantics (same as the Groq→Gemini fallback): a plan
 * failure, or EVERY step failing, returns `{ outcome: "fallback" }`
 * and the route runs the plain Deep answer. A single step failure
 * no longer discards successful findings (audit M3): the loop
 * returns a partial brief that discloses what could not be
 * checked. The user never sees a loop error. Thinking events
 * already emitted stay visible (they describe real work that
 * happened); a plan that fails before any step emits nothing.
 */

export type LoopTools = "none" | "grounding" | "code";

export type LoopGenerateInput = {
  prompt: string;
  tools: LoopTools;
  signal: AbortSignal;
};

export type LoopGenerateResult = {
  text: string;
  sources: GroundingSource[];
  /** Present only for `code` calls (the execution result parts). */
  code?: CodeExecutionExtract;
};

export type LoopGenerate = (
  input: LoopGenerateInput
) => Promise<LoopGenerateResult>;

/**
 * Executes one curated MCP tool step (MCP Phase 1). Injected by the
 * chat route, which owns the token, the rate limit, the audit log
 * and the usage meter — the runner only orchestrates. A failure
 * result (or a throw) falls the whole loop back to the plain Deep
 * answer; the route adds the honest one-line note.
 */
export type McpToolExecutor = (
  step: LoopStep,
  signal: AbortSignal
) => Promise<
  { success: true; text: string } | { success: false; error: string }
>;

/** Chat step-row event for one MCP tool call (running → done/error). */
export type ToolStepEvent = {
  id: string;
  label: string;
  state: "running" | "done" | "error";
};

export type LoopRunnerInput = {
  prompt: string;
  /** False when web is OFF or the grounding quota is cooling down. */
  webAvailable: boolean;
  generate: LoopGenerate;
  /** The request signal — a client disconnect aborts the loop. */
  signal: AbortSignal;
  /** Thinking-block narration (the route's loop emitter). */
  onThinking?: (text: string) => void;
  /**
   * MCP Phase 1: planner-facing catalogue for the user's enabled
   * connected tools (lib/mcp/registry.ts buildMcpCataloguePrompt).
   * Absent/empty = no MCP steps are offered or accepted.
   */
  mcpCatalogue?: string;
  /** Servers the user has enabled — parse-time allow-list. */
  mcpServerIds?: McpServerId[];
  /** Executes an "mcp" step; required for MCP steps to run. */
  executeMcpTool?: McpToolExecutor;
  /** Step-row narration for MCP calls (chat UI). */
  onToolStep?: (event: ToolStepEvent) => void;
  /**
   * Pre-made steps (months-verify-v2, trap fallback only): when
   * present and non-empty, the plan call is skipped and these steps
   * run directly. The route builds them from the question's trap
   * shape (`buildTrapLoopStep`), so the loop settles the trap
   * deterministically instead of the planner (Flash-Lite, low
   * thinking) deciding from the same trapped reading — the plan
   * prompt has no trap trigger, so a compliant planner returns
   * `direct` for months-28-days and the loop contributes nothing.
   */
  forcedSteps?: LoopStep[];
  /** Test seams — production always uses the constants. */
  now?: () => number;
  budgetMs?: number;
  stepTimeoutMs?: number;
};

export type LoopRunResult =
  | {
      outcome: "done";
      brief: string;
      sources: GroundingSource[];
      stepsUsed: number;
      /**
       * Step results (findings + code extracts). The route uses
       * these to bind a deterministic trap answer: the computed
       * number comes from the code extract, never from the brief
       * text the model generated.
       */
      results: LoopStepResult[];
      /** Failure reasons for steps that did not complete, when the
       *  brief is partial (audit M3). Absent = every step ran. */
      partialFailures?: string[];
    }
  | { outcome: "direct" }
  | { outcome: "fallback"; reason: string };

function capFinding(text: string): string {
  return capLoopFinding(text);
}

export async function runAgenticLoop(
  input: LoopRunnerInput
): Promise<LoopRunResult> {
  const now = input.now ?? Date.now;
  const budgetMs = input.budgetMs ?? AGENTIC_LOOP_BUDGET_MS;
  const stepTimeoutMs =
    input.stepTimeoutMs ?? AGENTIC_LOOP_STEP_TIMEOUT_MS;
  const startedAt = now();
  const remaining = () => remainingLoopBudgetMs(startedAt, now(), budgetMs);

  // One generation with its own timeout, aborted early on a client
  // disconnect. The timeout RACES the call (agent.ts withTimeout
  // pattern) instead of relying on the signal alone: a callee that
  // ignores its signal must not hang the loop — the race moves on
  // and the abort still tells the provider call to stop.
  const callWithTimeout = async (
    call: Omit<LoopGenerateInput, "signal">
  ): Promise<LoopGenerateResult> => {
    const timeoutMs = Math.max(0, Math.min(stepTimeoutMs, remaining()));
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ac.abort();
        reject(new Error("Agentic loop step timed out"));
      }, timeoutMs);
    });
    const onOuterAbort = () => ac.abort();
    input.signal.addEventListener("abort", onOuterAbort, { once: true });
    try {
      return await Promise.race([
        input.generate({ ...call, signal: ac.signal }),
        timeoutPromise,
      ]);
    } finally {
      clearTimeout(timer!);
      input.signal.removeEventListener("abort", onOuterAbort);
    }
  };

  // --- PLAN ---------------------------------------------------------------
  // Forced steps skip the plan call entirely: the route already
  // decided what the loop must do (trap fallback). The plan
  // narration still runs so the Thinking block shows the work.
  let plan: LoopPlan;
  if (input.forcedSteps && input.forcedSteps.length > 0) {
    plan = {
      direct: false,
      summary: "Targeted check for a trap question",
      steps: input.forcedSteps.slice(0, AGENTIC_LOOP_MAX_STEPS),
    };
  } else {
    let planText: string;
    try {
      planText = (
        await callWithTimeout({
          prompt: buildPlanPrompt(
            input.prompt,
            input.webAvailable,
            input.mcpCatalogue || undefined
          ),
          tools: "none",
        })
      ).text;
    } catch {
      return { outcome: "fallback", reason: "plan-call-failed" };
    }

    const parsedPlan = parseLoopPlan(planText, input.mcpServerIds ?? []);
    if (!parsedPlan) {
      return { outcome: "fallback", reason: "plan-unparseable" };
    }
    plan = parsedPlan;

    // MCP planner guard (live 2026-12-16): tools are connected and
    // the question is about the user's GitHub, but the planner
    // returned direct / search-only / compute-only. Running that
    // plan (or answering direct) presents model knowledge as repo
    // content — the live failure hallucinated a README summary.
    // Fall back with an mcp-* reason instead: the route answers
    // plainly AND emits the honest "Couldn't reach GitHub tools"
    // note. Forced steps skip this guard (trap/compute paths are
    // the route's deliberate decision, and the route's MCP gate
    // already excludes traps).
    if (
      input.mcpCatalogue &&
      looksLikeGitHubQuestion(input.prompt) &&
      !plan.steps.some((step) => step.kind === "mcp")
    ) {
      return { outcome: "fallback", reason: "mcp-plan-missing" };
    }
  }
  if (plan.direct) {
    return { outcome: "direct" };
  }

  input.onThinking?.(planThinkingText(plan));
  if (plan.droppedSteps && plan.droppedSteps > 0) {
    input.onThinking?.(
      `${plan.droppedSteps} planned step${plan.droppedSteps === 1 ? " was" : "s were"} not usable and skipped.`
    );
  }

  // --- ACT ------------------------------------------------------------------
  const results: LoopStepResult[] = [];
  const allSources: GroundingSource[] = [];
  const seenUris = new Set<string>();
  // Partial-failure record (M3): reasons for the route, labels for
  // the brief disclosure. Successful findings survive a sibling
  // step's failure.
  const failures: { reason: string; label: string }[] = [];

  for (let index = 0; index < plan.steps.length; index++) {
    const step: LoopStep = plan.steps[index];
    if (remaining() <= 0) {
      failures.push({ reason: "budget-exceeded", label: step.label });
      break;
    }
    input.onThinking?.(stepThinkingText(step, index, plan.steps.length));

    if (step.kind === "mcp") {
      // Connected-tool step (MCP Phase 1): no model call — the
      // injected executor talks to the MCP server. Same step
      // timeout race as generate calls, same finding cap, counts
      // against the same 5-step budget. A failure is recorded and
      // disclosed; other steps' findings still count (M3).
      const stepId = `mcp-${index}`;
      input.onToolStep?.({ id: stepId, label: step.label, state: "running" });
      if (!input.executeMcpTool || !step.mcp) {
        input.onToolStep?.({ id: stepId, label: step.label, state: "error" });
        failures.push({ reason: "mcp-not-configured", label: step.label });
        continue;
      }
      const timeoutMs = Math.max(0, Math.min(stepTimeoutMs, remaining()));
      const ac = new AbortController();
      let timer: ReturnType<typeof setTimeout>;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          ac.abort();
          reject(new Error("MCP tool step timed out"));
        }, timeoutMs);
      });
      const onOuterAbort = () => ac.abort();
      input.signal.addEventListener("abort", onOuterAbort, { once: true });
      let toolResult: Awaited<ReturnType<McpToolExecutor>> = {
        success: false,
        error: "MCP tool step failed.",
      };
      try {
        toolResult = await Promise.race([
          input.executeMcpTool(step, ac.signal),
          timeoutPromise,
        ]);
      } catch {
        input.onToolStep?.({ id: stepId, label: step.label, state: "error" });
        failures.push({
          reason: `mcp-failed:${step.mcp.toolName}`,
          label: step.label,
        });
        continue;
      } finally {
        clearTimeout(timer!);
        input.signal.removeEventListener("abort", onOuterAbort);
      }
      if (!toolResult.success || !toolResult.text.trim()) {
        input.onToolStep?.({ id: stepId, label: step.label, state: "error" });
        failures.push({
          reason: `mcp-failed:${step.mcp.toolName}`,
          label: step.label,
        });
        continue;
      }
      // Sanity check (M5): confirmation-only / wrong-repo results
      // are failures, not "done" findings.
      const sanity = verifyMcpFinding(step, toolResult.text);
      if (!sanity.ok) {
        input.onToolStep?.({ id: stepId, label: step.label, state: "error" });
        failures.push({
          reason: `mcp-failed:${step.mcp.toolName}`,
          label: step.label,
        });
        continue;
      }
      input.onToolStep?.({ id: stepId, label: step.label, state: "done" });
      results.push({ step, finding: capFinding(toolResult.text) });
      continue;
    }

    let generated: LoopGenerateResult;
    try {
      generated = await callWithTimeout({
        prompt:
          step.kind === "search"
            ? buildSearchStepPrompt(step, input.prompt)
            : buildComputeStepPrompt(step, input.prompt),
        tools: step.kind === "search" ? "grounding" : "code",
      });
    } catch {
      failures.push({
        reason: `step-failed:${step.kind}`,
        label: step.label,
      });
      continue;
    }

    if (step.kind === "compute") {
      // A compute step only counts when code actually ran
      // successfully — a text-only answer is not a verified
      // calculation, and passing it off as one would be dishonest.
      if (!generated.code || !isCodeExecutionOk(generated.code)) {
        failures.push({
          reason: "compute-not-executed",
          label: step.label,
        });
        continue;
      }
      const finding = capFinding(
        [generated.text, formatCodeExecutionFinding(generated.code)]
          .filter(Boolean)
          .join("\n")
      );
      if (!finding.trim()) {
        failures.push({ reason: "step-empty:compute", label: step.label });
        continue;
      }
      results.push({ step, finding, code: generated.code });
      continue;
    }

    // Search step: narration + source list (the brief cites them,
    // and the route emits the sources event from `allSources`).
    // Sources are only recorded for a non-empty finding, and the
    // citation line is reserved inside the cap so it is never the
    // first thing truncated away (audit H3).
    if (!generated.text.trim()) {
      failures.push({ reason: "step-empty:search", label: step.label });
      continue;
    }
    for (const source of generated.sources) {
      if (seenUris.has(source.uri)) continue;
      seenUris.add(source.uri);
      allSources.push(source);
    }
    const sourceLine =
      generated.sources.length > 0
        ? `\nSources: ${generated.sources
            .map((source) => `${source.title} (${source.uri})`)
            .join(", ")}`
        : "";
    const finding =
      sourceLine && sourceLine.length < LOOP_FINDING_CAP / 2
        ? truncateWithMarker(
            generated.text,
            LOOP_FINDING_CAP - sourceLine.length
          ) + sourceLine
        : capFinding(`${generated.text}${sourceLine}`);
    results.push({ step, finding });
  }

  // Every step failed: the plain fallback, with the first failure
  // as the reason (mcp-* reasons drive the route's honest note).
  if (results.length === 0) {
    return {
      outcome: "fallback",
      reason: failures[0]?.reason ?? "no-results",
    };
  }

  // --- VERIFY ---------------------------------------------------------------
  // Compute findings are verified by construction (see
  // verifyComputeFinding): code that ran successfully and printed a
  // result using the question's own numbers IS verified — a model
  // must never re-derive arithmetic (live 2026-11-28, the verify
  // model rejected a correct Python result for 987654321 x
  // 123456789). Only search findings go to the model verify call.
  let searchResults = results.filter((r) => r.step.kind === "search");
  let computeResults = results.filter((r) => r.step.kind === "compute");
  const mcpResults = results.filter((r) => r.step.kind === "mcp");

  // Unverified compute findings are dropped, not fatal to sibling
  // findings (M3); only when nothing usable remains does the loop
  // fall back, with the original reason.
  const verifiedCompute: typeof computeResults = [];
  for (const result of computeResults) {
    if (!result.code) {
      failures.push({
        reason: "compute-unverified:no code extract",
        label: result.step.label,
      });
      continue;
    }
    const checked = verifyComputeFinding(
      input.prompt,
      result.step,
      result.code
    );
    if (!checked.ok) {
      failures.push({
        reason: `compute-unverified:${checked.issue.slice(0, 120)}`,
        label: result.step.label,
      });
      continue;
    }
    verifiedCompute.push(result);
  }
  computeResults = verifiedCompute;

  let searchBrief = "";
  if (searchResults.length > 0) {
    let verifyFailure: string | null = null;
    if (remaining() <= 0) {
      verifyFailure = "budget-exceeded";
    } else {
      input.onThinking?.(verifyThinkingText());
      try {
        const verifyText = (
          await callWithTimeout({
            prompt: buildVerifyPrompt(input.prompt, plan, searchResults),
            tools: "none",
          })
        ).text;
        const verified = parseVerifyResult(verifyText);
        if (!verified) {
          verifyFailure = "verify-unparseable";
        } else if (!verified.ok) {
          verifyFailure = `verify-rejected:${verified.issue.slice(0, 120)}`;
        } else {
          searchBrief = verified.brief;
        }
      } catch {
        verifyFailure = "verify-call-failed";
      }
    }
    if (verifyFailure) {
      // Search findings that did not verify are dropped; MCP and
      // compute findings still answer, with disclosure (M3).
      for (const result of searchResults) {
        failures.push({ reason: verifyFailure, label: result.step.label });
      }
      searchResults = [];
      searchBrief = "";
    }
  }

  const usableResults = [...mcpResults, ...searchResults, ...computeResults];
  if (usableResults.length === 0) {
    return {
      outcome: "fallback",
      reason: failures[0]?.reason ?? "no-results",
    };
  }

  const brief = buildLoopBrief({
    searchBrief,
    computeResults,
    mcpResults,
    partialFailures: failures.map((failure) => failure.label),
  });

  return {
    outcome: "done",
    brief,
    // Sources only ride along when search findings actually did.
    sources: searchResults.length > 0 ? allSources : [],
    stepsUsed: usableResults.length,
    results: usableResults,
    ...(failures.length > 0
      ? { partialFailures: failures.map((failure) => failure.reason) }
      : {}),
  };
}
