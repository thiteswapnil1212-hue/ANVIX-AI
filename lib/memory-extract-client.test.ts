import test from "node:test";
import assert from "node:assert/strict";
import {
  extractMemoriesOnClose,
  requestMemoryExtraction,
  resetMemoryExtractAttempts,
} from "./memory-extract-client.ts";

const messages = [
  { role: "user" as const, content: "I prefer TypeScript" },
  { role: "assistant" as const, content: "Noted" },
];

test("extraction is fire-and-forget once: non-200 is final, no retry", async () => {
  resetMemoryExtractAttempts();
  let calls = 0;
  const deps = {
    authHeaders: async () => ({}),
    fetchFn: (async () => {
      calls += 1;
      return new Response("{}", { status: 503 });
    }) as typeof fetch,
  };
  const first = await requestMemoryExtraction(
    { conversationId: "c1", userTurnCount: 6, messages },
    deps
  );
  assert.deepEqual(first, { ok: false, status: 503, skipped: false });
  const second = await requestMemoryExtraction(
    { conversationId: "c1", userTurnCount: 6, messages },
    deps
  );
  assert.equal(second.skipped, true);
  assert.equal(calls, 1);
});

test("extract-on-close gates on unextracted turns and uses keepalive", async () => {
  resetMemoryExtractAttempts();
  let seenKeepalive: unknown;
  const deps = {
    authHeaders: async () => ({}),
    fetchFn: (async (_url: string, init: RequestInit) => {
      seenKeepalive = init.keepalive;
      return new Response("{}", { status: 200 });
    }) as typeof fetch,
  };
  // One user turn: below the gate, nothing sent.
  assert.equal(
    await extractMemoriesOnClose(
      {
        conversationId: "c2",
        userTurnCount: 1,
        lastExtractedTurnCount: null,
        messages,
      },
      deps
    ),
    null
  );
  const result = await extractMemoriesOnClose(
    {
      conversationId: "c2",
      userTurnCount: 3,
      lastExtractedTurnCount: null,
      messages,
    },
    deps
  );
  assert.equal(result?.ok, true);
  assert.equal(seenKeepalive, true);
});
