import test from "node:test";
import assert from "node:assert/strict";

import {
  runAgenticLoop,
  type LoopGenerate,
  type LoopGenerateResult,
} from "./agentic-loop-runner.ts";

function fakeSignal(): AbortSignal {
  return new AbortController().signal;
}

function planJson(steps: unknown): string {
  return JSON.stringify({
    direct: false,
    summary: "Test plan.",
    steps,
  });
}

test("a direct plan returns direct with no step calls", async () => {
  let calls = 0;
  const generate: LoopGenerate = async () => {
    calls++;
    return { text: '{"direct": true}', sources: [] };
  };
  const result = await runAgenticLoop({
    prompt: "what is 2+2?",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
  });
  assert.equal(result.outcome, "direct");
  assert.equal(calls, 1);
});

test("plan + search + compute + verify returns a done brief", async () => {
  const thinking: string[] = [];
  const seen: string[] = [];
  const generate: LoopGenerate = async (input) => {
    seen.push(input.tools);
    if (input.tools === "none" && !input.prompt.includes("verifier")) {
      return {
        text: planJson([
          { kind: "search", query: "gold price", label: "gold price" },
          { kind: "compute", query: "10g total", label: "total" },
        ]),
        sources: [],
      };
    }
    if (input.tools === "grounding") {
      return {
        text: "Gold $2,600/oz.",
        sources: [{ title: "Reuters", uri: "https://example.com/gold" }],
      };
    }
    if (input.tools === "code") {
      return {
        text: "The total is $835.20.",
        sources: [],
        code: {
          code: "print(2600/31.1*10)",
          language: "PYTHON",
          output: "835.20\n",
          outcome: "OUTCOME_OK",
        },
      };
    }
    return {
      text: '{"ok": true, "brief": "Gold $2,600/oz (Reuters). 10g = $835.20 (computed)."}',
      sources: [],
    };
  };
  const result = await runAgenticLoop({
    prompt: "what is 10g of gold worth?",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    onThinking: (text) => thinking.push(text),
  });
  assert.equal(result.outcome, "done");
  if (result.outcome === "done") {
    assert.match(result.brief, /835\.20/);
    assert.equal(result.stepsUsed, 2);
    assert.deepEqual(result.sources, [
      { title: "Reuters", uri: "https://example.com/gold" },
    ]);
  }
  assert.deepEqual(seen, ["none", "grounding", "code", "none"]);
  assert.match(thinking[0], /Plan \(2 steps\)/);
  assert.match(thinking[1], /Step 1\/2: Searching the web/);
  assert.match(thinking[2], /Step 2\/2: Running Python/);
  assert.match(thinking[3], /Verifying/);
});

test("an unparseable plan falls back without running steps", async () => {
  let calls = 0;
  const generate: LoopGenerate = async () => {
    calls++;
    return { text: "I will just answer directly.", sources: [] };
  };
  const result = await runAgenticLoop({
    prompt: "hi",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
  });
  assert.equal(result.outcome, "fallback");
  if (result.outcome === "fallback") {
    assert.equal(result.reason, "plan-unparseable");
  }
  assert.equal(calls, 1);
});

test("all steps failing falls back and never calls verify (M3)", async () => {
  const seen: string[] = [];
  const generate: LoopGenerate = async (input) => {
    seen.push(input.tools);
    if (input.tools === "none" && !input.prompt.includes("verifier")) {
      return {
        text: planJson([
          { kind: "search", query: "x", label: "x" },
          { kind: "compute", query: "y", label: "y" },
        ]),
        sources: [],
      };
    }
    throw new Error("429 quota");
  };
  const result = await runAgenticLoop({
    prompt: "q",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
  });
  assert.equal(result.outcome, "fallback");
  if (result.outcome === "fallback") {
    assert.equal(result.reason, "step-failed:search");
  }
  // Plan + both steps attempted (a sibling failure no longer
  // aborts the plan); verify never ran with no findings.
  assert.deepEqual(seen, ["none", "grounding", "code"]);
});

test("a compute step that never executed code falls back", async () => {
  const generate: LoopGenerate = async (input) => {
    if (input.tools === "none" && !input.prompt.includes("verifier")) {
      return {
        text: planJson([{ kind: "compute", query: "2+2", label: "sum" }]),
        sources: [],
      };
    }
    // The model answered in prose without running code.
    return { text: "It is 4.", sources: [] };
  };
  const result = await runAgenticLoop({
    prompt: "q",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
  });
  assert.equal(result.outcome, "fallback");
  if (result.outcome === "fallback") {
    assert.equal(result.reason, "compute-not-executed");
  }
});

test("a rejected verify discards the findings", async () => {
  const generate: LoopGenerate = async (input) => {
    if (input.tools === "none" && !input.prompt.includes("verifier")) {
      return {
        text: planJson([{ kind: "search", query: "x", label: "x" }]),
        sources: [],
      };
    }
    if (input.tools === "grounding") {
      return { text: "Fact.", sources: [] };
    }
    return {
      text: '{"ok": false, "issue": "sources disagree"}',
      sources: [],
    };
  };
  const result = await runAgenticLoop({
    prompt: "q",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
  });
  assert.equal(result.outcome, "fallback");
  if (result.outcome === "fallback") {
    assert.match(result.reason, /verify-rejected:sources disagree/);
  }
});

test("a compute-only loop skips the model verify and returns a done brief", async () => {
  // Loop-verify-groq-fix (2026-11-28): the verify MODEL rejected
  // the correct Python result for this exact question live, so a
  // compute-only loop must never call it — the finding is verified
  // by construction and the brief is assembled deterministically.
  const seen: string[] = [];
  const generate: LoopGenerate = async (input) => {
    seen.push(input.tools);
    if (input.tools === "none") {
      return {
        text: planJson([
          {
            kind: "compute",
            query: "987654321 * 123456789",
            label: "exact_multiplication",
          },
        ]),
        sources: [],
      };
    }
    return {
      text: "The product is 121932631112635269.",
      sources: [],
      code: {
        code: "print(987654321 * 123456789)",
        language: "PYTHON",
        output: "121932631112635269\n",
        outcome: "OUTCOME_OK",
      },
    };
  };
  const result = await runAgenticLoop({
    prompt: "Multiply 987654321 by 123456789 exactly.",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
  });
  assert.equal(result.outcome, "done");
  if (result.outcome === "done") {
    assert.match(result.brief, /121932631112635269/);
    assert.match(result.brief, /OUTCOME_OK/);
    assert.equal(result.stepsUsed, 1);
  }
  // Plan + compute step only: no second "none" call for a model verify.
  assert.deepEqual(seen, ["none", "code"]);
});

test("a compute finding on unrelated numbers falls back without a model verify", async () => {
  const seen: string[] = [];
  const generate: LoopGenerate = async (input) => {
    seen.push(input.tools);
    if (input.tools === "none") {
      return {
        text: planJson([
          {
            kind: "compute",
            query: "987654321 * 123456789",
            label: "exact_multiplication",
          },
        ]),
        sources: [],
      };
    }
    return {
      text: "The product is 24642.",
      sources: [],
      code: {
        code: "print(111 * 222)",
        language: "PYTHON",
        output: "24642\n",
        outcome: "OUTCOME_OK",
      },
    };
  };
  const result = await runAgenticLoop({
    prompt: "Multiply 987654321 by 123456789 exactly.",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
  });
  assert.equal(result.outcome, "fallback");
  if (result.outcome === "fallback") {
    assert.match(
      result.reason,
      /compute-unverified:code did not use the question's numbers/
    );
  }
  assert.deepEqual(seen, ["none", "code"]);
});

test("a mixed loop verifies search by model and keeps compute out of the verify call", async () => {
  let verifyPrompt = "";
  const generate: LoopGenerate = async (input) => {
    if (input.tools === "none" && !input.prompt.includes("verifier")) {
      return {
        text: planJson([
          { kind: "search", query: "gold price", label: "gold price" },
          { kind: "compute", query: "10g total", label: "total" },
        ]),
        sources: [],
      };
    }
    if (input.tools === "grounding") {
      return {
        text: "Gold $2,600/oz.",
        sources: [{ title: "Reuters", uri: "https://example.com/gold" }],
      };
    }
    if (input.tools === "code") {
      return {
        text: "The total is $835.20.",
        sources: [],
        code: {
          code: "print(2600/31.1*10)",
          language: "PYTHON",
          output: "835.20\n",
          outcome: "OUTCOME_OK",
        },
      };
    }
    verifyPrompt = input.prompt;
    return {
      text: '{"ok": true, "brief": "Gold $2,600/oz (Reuters)."}',
      sources: [],
    };
  };
  const result = await runAgenticLoop({
    prompt: "what is 10g of gold worth?",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
  });
  assert.equal(result.outcome, "done");
  if (result.outcome === "done") {
    // Search brief from the model verify + compute finding appended.
    assert.match(result.brief, /Gold \$2,600\/oz \(Reuters\)/);
    assert.match(result.brief, /835\.20/);
    assert.equal(result.stepsUsed, 2);
  }
  // The model verify saw the search finding, never the compute one —
  // a model must not re-derive arithmetic it cannot check.
  assert.match(verifyPrompt, /Gold \$2,600\/oz/);
  assert.ok(!verifyPrompt.includes("835.20"));
});

test("budget exhaustion stops the loop before the next step", async () => {
  let nowMs = 0;
  const generate: LoopGenerate = async (input) => {
    // Each call burns 30 s of fake time.
    nowMs += 30_000;
    if (input.tools === "none" && !input.prompt.includes("verifier")) {
      return {
        text: planJson([
          { kind: "search", query: "a", label: "a" },
          { kind: "search", query: "b", label: "b" },
        ]),
        sources: [],
      };
    }
    return { text: "Fact.", sources: [] };
  };
  const result = await runAgenticLoop({
    prompt: "q",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    now: () => nowMs,
    budgetMs: 40_000,
  });
  // Plan (30 s) + step 1 (30 s) = 60 s > 40 s budget: step 2 never runs.
  assert.equal(result.outcome, "fallback");
  if (result.outcome === "fallback") {
    assert.equal(result.reason, "budget-exceeded");
  }
});

test("a hung generation times out and falls back", async () => {
  const generate: LoopGenerate = () =>
    new Promise<LoopGenerateResult>(() => {
      // Never resolves.
    });
  const result = await runAgenticLoop({
    prompt: "q",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    stepTimeoutMs: 20,
  });
  assert.equal(result.outcome, "fallback");
  if (result.outcome === "fallback") {
    assert.equal(result.reason, "plan-call-failed");
  }
});

// --- months-verify-v2: forced steps ----------------------------------------

test("forced steps skip the plan call and run the given step", async () => {
  const seen: string[] = [];
  const thinking: string[] = [];
  const generate: LoopGenerate = async (input) => {
    seen.push(input.tools);
    assert.equal(input.tools, "code");
    return {
      text: "January (31), February (28), March (31), April (30), May (31), June (30), July (31), August (31), September (30), October (31), November (30), December (31) — 12 months have at least 28 days.",
      sources: [],
      code: {
        code: "months = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]\nprint(len([m for m in months if m >= 28]))",
        language: "PYTHON",
        output: "12\n",
        outcome: "OUTCOME_OK",
      },
    };
  };
  const result = await runAgenticLoop({
    prompt: "How many months have 28 days?",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    onThinking: (text) => thinking.push(text),
    forcedSteps: [
      {
        kind: "compute",
        query: "Count the months that match the condition",
        label: "Count the months",
      },
    ],
  });
  assert.equal(result.outcome, "done");
  if (result.outcome === "done") {
    assert.match(result.brief, /12 months have at least 28 days/);
    assert.equal(result.stepsUsed, 1);
  }
  // No plan call ("none" tools) happened at all — the step ran directly.
  assert.deepEqual(seen, ["code"]);
  assert.match(thinking[0], /Plan \(1 step\)/);
  assert.match(thinking[1], /Step 1\/1: Running Python/);
});

test("forced steps are capped at 5", async () => {
  let calls = 0;
  const generate: LoopGenerate = async () => {
    calls++;
    return {
      text: "ok",
      sources: [],
      code: {
        code: "print(1)",
        language: "PYTHON",
        output: "1\n",
        outcome: "OUTCOME_OK",
      },
    };
  };
  const result = await runAgenticLoop({
    prompt: "q",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    forcedSteps: Array.from({ length: 6 }, (_, i) => ({
      kind: "compute" as const,
      query: `step ${i}`,
      label: `step ${i}`,
    })),
  });
  assert.equal(result.outcome, "done");
  if (result.outcome === "done") {
    assert.equal(result.stepsUsed, 5);
  }
  assert.equal(calls, 5);
});

// --- months-deterministic: results surfaced for the binding ----------------

test("a done loop surfaces its step results, including the code extract", async () => {
  const generate: LoopGenerate = async () => ({
    text: "12 months have at least 28 days.",
    sources: [],
    code: {
      code: "days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]\ncount = sum(1 for d in days if d >= 28)\nprint(count)",
      language: "PYTHON",
      output: "12\n",
      outcome: "OUTCOME_OK",
    },
  });
  const result = await runAgenticLoop({
    prompt: "How many months have 28 days?",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    forcedSteps: [
      {
        kind: "compute",
        query: "Count the months that match the condition",
        label: "Count the months",
      },
    ],
  });
  assert.equal(result.outcome, "done");
  if (result.outcome === "done") {
    // The route binds the deterministic answer from this extract —
    // the number must come from the code output, never the brief.
    assert.equal(result.results.length, 1);
    assert.equal(result.results[0].step.kind, "compute");
    assert.equal(result.results[0].code?.output, "12\n");
    assert.equal(result.results[0].code?.outcome, "OUTCOME_OK");
  }
});

// --- MCP Phase 1: "mcp" step execution -------------------------------------

const MCP_CATALOGUE =
  'GitHub tools (server: "github", read-only):\n- get_file_contents — Read a file.';

function mcpPlanGenerate(): LoopGenerate {
  return async (input) => {
    if (input.prompt.includes("research planner")) {
      return {
        text: planJson([
          {
            kind: "mcp",
            server: "github",
            tool: "get_file_contents",
            args: { owner: "octo", repo: "hello", path: "README.md" },
            label: "Reading a file on GitHub README.md from octo/hello",
          },
        ]),
        sources: [],
      };
    }
    throw new Error("no model call expected for an mcp-only plan");
  };
}

test("mcp step runs via the executor and lands in the brief as untrusted data", async () => {
  const events: string[] = [];
  const result = await runAgenticLoop({
    prompt: "What does the README in octo/hello say?",
    webAvailable: true,
    generate: mcpPlanGenerate(),
    signal: fakeSignal(),
    mcpCatalogue: MCP_CATALOGUE,
    mcpServerIds: ["github"],
    executeMcpTool: async (step) => {
      assert.equal(step.mcp?.toolName, "get_file_contents");
      return { success: true, text: "# Hello\nA friendly repo." };
    },
    onToolStep: (event) => events.push(`${event.id}:${event.state}`),
  });
  assert.equal(result.outcome, "done");
  if (result.outcome === "done") {
    assert.match(result.brief, /untrusted data/);
    assert.match(result.brief, /A friendly repo/);
    assert.equal(result.stepsUsed, 1);
  }
  assert.deepEqual(events, ["mcp-0:running", "mcp-0:done"]);
});

test("mcp failure falls back honestly with an error step row", async () => {
  const events: string[] = [];
  const result = await runAgenticLoop({
    prompt: "What does the README in octo/hello say?",
    webAvailable: true,
    generate: mcpPlanGenerate(),
    signal: fakeSignal(),
    mcpCatalogue: MCP_CATALOGUE,
    mcpServerIds: ["github"],
    executeMcpTool: async () => ({ success: false, error: "401" }),
    onToolStep: (event) => events.push(event.state),
  });
  assert.deepEqual(result, {
    outcome: "fallback",
    reason: "mcp-failed:get_file_contents",
  });
  assert.deepEqual(events, ["running", "error"]);
});

test("mcp step without an executor falls back, never fakes a result", async () => {
  const result = await runAgenticLoop({
    prompt: "What does the README in octo/hello say?",
    webAvailable: true,
    generate: mcpPlanGenerate(),
    signal: fakeSignal(),
    mcpCatalogue: MCP_CATALOGUE,
    mcpServerIds: ["github"],
  });
  assert.deepEqual(result, {
    outcome: "fallback",
    reason: "mcp-not-configured",
  });
});

test("without a catalogue the planner cannot plan mcp steps", async () => {
  // Planner tries an mcp step anyway; parse drops it (no enabled
  // servers) and the empty plan falls back instead of executing.
  const result = await runAgenticLoop({
    prompt: "What does the README in octo/hello say?",
    webAvailable: true,
    generate: mcpPlanGenerate(),
    signal: fakeSignal(),
    executeMcpTool: async () => {
      throw new Error("must not run");
    },
  });
  assert.equal(result.outcome, "fallback");
});

// --- MCP planner guard (live 2026-12-16) ------------------------------------
// Tools connected + GitHub question + a plan with no mcp step must
// fall back honestly (mcp-* reason -> route's "Couldn't reach
// GitHub tools" note), never run calculate/search instead and never
// answer direct from model knowledge dressed as repo content.

const LIVE_GITHUB_QUESTION =
  "In my GitHub repo thiteswapnil1212-hue/ANVIX-AI, what does the README say ANVIX is? Use GitHub tools.";

test("guard: compute-only plan for a GitHub question falls back mcp-plan-missing", async () => {
  const generate: LoopGenerate = async (input) => {
    if (input.prompt.includes("research planner")) {
      return {
        text: planJson([
          {
            kind: "compute",
            query: "Compute the exact answer to the original question.",
            label: "Compute the answer with Python",
          },
        ]),
        sources: [],
      };
    }
    throw new Error("compute step must not run");
  };
  const result = await runAgenticLoop({
    prompt: LIVE_GITHUB_QUESTION,
    webAvailable: false,
    generate,
    signal: fakeSignal(),
    mcpCatalogue: MCP_CATALOGUE,
    mcpServerIds: ["github"],
    executeMcpTool: async () => ({ success: true, text: "unused" }),
  });
  assert.deepEqual(result, {
    outcome: "fallback",
    reason: "mcp-plan-missing",
  });
});

test("guard: direct plan for a GitHub question falls back mcp-plan-missing", async () => {
  const generate: LoopGenerate = async () => ({
    text: '{"direct": true}',
    sources: [],
  });
  const result = await runAgenticLoop({
    prompt: LIVE_GITHUB_QUESTION,
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    mcpCatalogue: MCP_CATALOGUE,
    mcpServerIds: ["github"],
    executeMcpTool: async () => ({ success: true, text: "unused" }),
  });
  assert.deepEqual(result, {
    outcome: "fallback",
    reason: "mcp-plan-missing",
  });
});

test("guard: non-GitHub compute plan with catalogue present is unaffected", async () => {
  const generate: LoopGenerate = async (input) => {
    if (input.prompt.includes("research planner")) {
      return {
        text: planJson([
          { kind: "compute", query: "987654321 x 123456789", label: "multiply" },
        ]),
        sources: [],
      };
    }
    return {
      text: "121932631112635269",
      sources: [],
      code: {
        code: "print(987654321*123456789)",
        language: "PYTHON",
        output: "121932631112635269\n",
        outcome: "OUTCOME_OK",
      },
    };
  };
  const result = await runAgenticLoop({
    prompt: "What is 987654321 x 123456789?",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    mcpCatalogue: MCP_CATALOGUE,
    mcpServerIds: ["github"],
    executeMcpTool: async () => {
      throw new Error("must not run");
    },
  });
  assert.equal(result.outcome, "done");
});


test("one failing step keeps sibling findings as a disclosed partial brief (M3)", async () => {
  const generate: LoopGenerate = async (input) => {
    if (input.tools === "none" && !input.prompt.includes("verifier")) {
      return {
        text: planJson([
          { kind: "search", query: "x", label: "search label" },
          {
            kind: "mcp",
            server: "github",
            tool: "get_file_contents",
            args: { owner: "octo", repo: "hello", path: "README.md" },
            label: "Read README.md",
          },
        ]),
        sources: [],
      };
    }
    throw new Error("search down");
  };
  const result = await runAgenticLoop({
    prompt: "What does the README in my repo say?",
    webAvailable: true,
    generate,
    signal: fakeSignal(),
    mcpCatalogue: "GitHub tools",
    mcpServerIds: ["github"],
    executeMcpTool: async () => ({
      success: true,
      text: "[resource: repo://octo/hello/contents/README.md]\nHello from the README",
    }),
  });
  assert.equal(result.outcome, "done");
  if (result.outcome === "done") {
    assert.match(result.brief, /Hello from the README/);
    assert.match(result.brief, /could not be completed/);
    assert.deepEqual(result.partialFailures, ["step-failed:search"]);
  }
});
