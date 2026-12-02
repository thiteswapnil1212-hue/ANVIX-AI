import test from "node:test";
import assert from "node:assert/strict";

import {
  GroqError,
  streamGroqChatCompletion,
} from "./client.ts";
import {
  GROQ_API_URL,
  GROQ_DEEP_MODEL_CHAIN,
  groqMaxCompletionTokensForModel,
} from "./config.ts";

/** Build a fake streaming SSE Response from raw chunk strings. */
function sseResponse(chunks: string[], status = 200): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function sseData(delta: Record<string, unknown>): string {
  return `data: ${JSON.stringify({ choices: [{ delta }] })}\n`;
}

function collect() {
  const thinking: string[] = [];
  const text: string[] = [];
  return {
    thinking,
    text,
    callbacks: {
      onThinking: (t: string) => thinking.push(t),
      onText: (t: string) => text.push(t),
    },
  };
}

test("client posts to the Groq OpenAI-compatible endpoint with the chain model + reasoning effort", async () => {
  let seenUrl = "";
  let seenInit: RequestInit | undefined;
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seenUrl = url;
    seenInit = init;
    return sseResponse([sseData({ content: "hi" }), "data: [DONE]\n"]);
  }) as typeof fetch;

  const { callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[0],
    reasoningEffort: "high",
    systemInstruction: "Behave.",
    prompt: "Hello",
    fetchImpl,
    ...callbacks,
  });

  assert.equal(seenUrl, `${GROQ_API_URL}/chat/completions`);
  assert.equal(seenInit?.method, "POST");
  const headers = seenInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer gsk-test");
  const body = JSON.parse(String(seenInit?.body)) as Record<string, unknown>;
  assert.equal(body.model, "openai/gpt-oss-120b");
  assert.equal(body.reasoning_effort, "high");
  // Loop-verify-groq-fix (2026-11-28): the client used to send no
  // completion budget, so Groq capped reasoning + answer at its
  // 1024-token default and hard questions ended with no answer text.
  // The budget must ride on every call, per model (R10): 65,536
  // for the 120B primary, 16,384 for Qwen (its max).
  assert.equal(
    body.max_completion_tokens,
    groqMaxCompletionTokensForModel("openai/gpt-oss-120b")
  );
  assert.equal(body.max_completion_tokens, 65_536);
  assert.equal(body.stream, true);
  assert.deepEqual(body.messages, [
    { role: "system", content: "Behave." },
    { role: "user", content: "Hello" },
  ]);
});

test("client omits reasoning_effort when none is given (Groq default applies)", async () => {
  let seenInit: RequestInit | undefined;
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    seenInit = init;
    return sseResponse([sseData({ content: "hi" }), "data: [DONE]\n"]);
  }) as typeof fetch;

  const { callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[2],
    systemInstruction: "",
    prompt: "Hello",
    fetchImpl,
    ...callbacks,
  });

  const body = JSON.parse(String(seenInit?.body)) as Record<string, unknown>;
  assert.equal(body.model, "qwen/qwen3.8-27b");
  assert.equal("reasoning_effort" in body, false);
  // Qwen's per-model budget rides along too (R10): 16,384, its max.
  assert.equal(body.max_completion_tokens, 16_384);
});

test("client strips think tags from the answer and routes them to thinking", async () => {
  const fetchImpl = (async () =>
    sseResponse([
      sseData({ content: "<think>First I check the maths.</think>" }),
      sseData({ content: "The answer is 42." }),
      "data: [DONE]\n",
    ])) as typeof fetch;

  const { thinking, text, callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[0],
    systemInstruction: "",
    prompt: "What is 17 + 25?",
    fetchImpl,
    ...callbacks,
  });

  assert.deepEqual(thinking, ["First I check the maths."]);
  assert.deepEqual(text, ["The answer is 42."]);
});

test("client routes reasoning_content deltas to thinking", async () => {
  const fetchImpl = (async () =>
    sseResponse([
      sseData({ reasoning_content: "Let me think." }),
      sseData({ content: "42" }),
      "data: [DONE]\n",
    ])) as typeof fetch;

  const { thinking, text, callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[0],
    systemInstruction: "",
    prompt: "x",
    fetchImpl,
    ...callbacks,
  });

  assert.deepEqual(thinking, ["Let me think."]);
  assert.deepEqual(text, ["42"]);
});

test("client never leaks a think tag split across SSE chunks", async () => {
  const fetchImpl = (async () =>
    sseResponse([
      sseData({ content: "<thi" }),
      sseData({ content: "nk>reasoning here</thi" }),
      sseData({ content: "nk>final." }),
      "data: [DONE]\n",
    ])) as typeof fetch;

  const { thinking, text, callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[0],
    systemInstruction: "",
    prompt: "x",
    fetchImpl,
    ...callbacks,
  });

  assert.deepEqual(thinking, ["reasoning here"]);
  assert.deepEqual(text, ["final."]);
  assert.ok(!text.join("").includes("<think"));
});

test("client resolves with reasoning only and no answer text (the no-answer failure case)", async () => {
  // The live no-answer failure (2026-11-28, both chain models on a
  // hard question): the model reasoned, then the stream ended with
  // no answer text. The client must surface the reasoning through
  // onThinking and resolve cleanly with empty text — it is the
  // ROUTE that decides this attempt failed (retracting the shown
  // reasoning with thinking-clear and trying the next model), not
  // the client. A resolve (not a throw) is what lets the route
  // take the clean-finish path instead of the error path.
  const fetchImpl = (async () =>
    sseResponse([
      sseData({ reasoning_content: "Step one: multiply." }),
      sseData({ reasoning_content: "Step two: check." }),
      "data: [DONE]\n",
    ])) as typeof fetch;

  const { thinking, text, callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[0],
    systemInstruction: "",
    prompt: "x",
    fetchImpl,
    ...callbacks,
  });

  assert.deepEqual(thinking, ["Step one: multiply.", "Step two: check."]);
  assert.deepEqual(text, []);
});

test("client throws GroqError with the status on a non-OK response", async () => {
  const fetchImpl = (async () =>
    new Response("rate limited", { status: 429 })) as typeof fetch;

  const { callbacks } = collect();
  await assert.rejects(
    () =>
      streamGroqChatCompletion({
        apiKey: "gsk-test",
        model: GROQ_DEEP_MODEL_CHAIN[0],
        systemInstruction: "",
        prompt: "x",
        fetchImpl,
        ...callbacks,
      }),
    (error: unknown) => {
      assert.ok(error instanceof GroqError);
      assert.equal((error as GroqError).status, 429);
      return true;
    }
  );
});

test("client skips malformed SSE lines and stops at [DONE]", async () => {
  const fetchImpl = (async () =>
    sseResponse([
      "data: {not json\n",
      sseData({ content: "kept" }),
      "data: [DONE]\n",
      sseData({ content: "dropped" }),
    ])) as typeof fetch;

  const { text, callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[0],
    systemInstruction: "",
    prompt: "x",
    fetchImpl,
    ...callbacks,
  });

  assert.deepEqual(text, ["kept"]);
});

test("client inserts history turns between system and current prompt", async () => {
  let seenInit: RequestInit | undefined;
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    seenInit = init;
    return sseResponse([sseData({ content: "teal" }), "data: [DONE]\n"]);
  }) as typeof fetch;

  const { callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[0],
    systemInstruction: "Behave.",
    prompt: "What is my favourite colour?",
    history: [
      { role: "user", content: "My favourite colour is teal." },
      { role: "assistant", content: "Noted, teal it is." },
    ],
    fetchImpl,
    ...callbacks,
  });

  const body = JSON.parse(String(seenInit?.body)) as Record<string, unknown>;
  assert.deepEqual(body.messages, [
    { role: "system", content: "Behave." },
    { role: "user", content: "My favourite colour is teal." },
    { role: "assistant", content: "Noted, teal it is." },
    { role: "user", content: "What is my favourite colour?" },
  ]);
});

test("client without history sends the old single-turn messages", async () => {
  let seenInit: RequestInit | undefined;
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    seenInit = init;
    return sseResponse([sseData({ content: "hi" }), "data: [DONE]\n"]);
  }) as typeof fetch;

  const { callbacks } = collect();
  await streamGroqChatCompletion({
    apiKey: "gsk-test",
    model: GROQ_DEEP_MODEL_CHAIN[0],
    systemInstruction: "Behave.",
    prompt: "Hello",
    fetchImpl,
    ...callbacks,
  });

  const body = JSON.parse(String(seenInit?.body)) as Record<string, unknown>;
  assert.deepEqual(body.messages, [
    { role: "system", content: "Behave." },
    { role: "user", content: "Hello" },
  ]);
});
