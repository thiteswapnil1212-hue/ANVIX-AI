import test from "node:test";
import assert from "node:assert/strict";

import {
  buildPollinationsUrl,
  fetchPollinationsImage,
  IMAGE_PROVIDER_NOTE,
  isPollinationsRateLimit,
  parseRetryAfter,
  POLLINATIONS_MAX_PROMPT_CHARS,
  validateImagePrompt,
} from "./pollinations.ts";

test("image provider note is Latin-1 safe for the response header", () => {
  // Regression: an em dash in this note made Response construction
  // throw ("Cannot convert argument to a ByteString") and the image
  // endpoint answered a bare 500 on every success (2026-11-27).
  for (const char of IMAGE_PROVIDER_NOTE) {
    const code = char.codePointAt(0);
    assert.ok(
      code !== undefined && code <= 255,
      `non-Latin-1 char ${JSON.stringify(char)} in provider note`
    );
  }
  assert.ok(!IMAGE_PROVIDER_NOTE.includes("—"));
});

test("buildPollinationsUrl encodes the prompt and pins Sana at 768", () => {
  const url = buildPollinationsUrl("a red kite over Pune");
  assert.ok(url.startsWith("https://image.pollinations.ai/prompt/a%20red%20kite%20over%20Pune?"));
  assert.ok(url.includes("model=sana"));
  assert.ok(url.includes("width=768"));
  assert.ok(url.includes("height=768"));
});

test("buildPollinationsUrl clamps dimensions to 768 max", () => {
  const url = buildPollinationsUrl("x", { width: 2048, height: 10 });
  assert.ok(url.includes("width=768"));
  assert.ok(url.includes("height=64"));
});

test("validateImagePrompt rejects empty and over-long prompts", () => {
  assert.deepEqual(validateImagePrompt("  "), {
    ok: false,
    error: "Describe the image you want.",
  });
  assert.deepEqual(validateImagePrompt(42), {
    ok: false,
    error: "Describe the image you want.",
  });
  assert.equal(
    validateImagePrompt("a".repeat(POLLINATIONS_MAX_PROMPT_CHARS + 1)).ok,
    false
  );
  assert.deepEqual(validateImagePrompt("  a cat  "), {
    ok: true,
    prompt: "a cat",
  });
});

test("parseRetryAfter handles seconds, dates, and junk", () => {
  assert.equal(parseRetryAfter(null), 45);
  assert.equal(parseRetryAfter("20"), 20);
  assert.equal(parseRetryAfter("9999"), 300);
  assert.equal(
    parseRetryAfter("Sun, 22 Nov 2026 12:01:00 GMT", Date.parse("2026-11-22T12:00:00Z")),
    60
  );
  assert.equal(parseRetryAfter("junk"), 45);
});

test("Pollinations slow-down is 402 or 429", () => {
  assert.equal(isPollinationsRateLimit(402), true);
  assert.equal(isPollinationsRateLimit(429), true);
  assert.equal(isPollinationsRateLimit(500), false);
});

// Q3 Images (QA 2026-12-04): the first generation failed honestly
// and a manual retry succeeded. The fetch now retries ONCE
// automatically; the honest error survives when the retry fails too.

function okResponse(): Response {
  return new Response("fake-image-bytes", {
    status: 200,
    headers: { "Content-Type": "image/jpeg" },
  });
}

function errorResponse(status: number): Response {
  return new Response("upstream failed", { status });
}

function timeoutError(): Error {
  const error = new Error("The operation timed out.");
  error.name = "TimeoutError";
  return error;
}

test("fetchPollinationsImage retries once after a 500 and returns the success", async () => {
  const calls: string[] = [];
  const stub = async (url: string) => {
    calls.push(url);
    return calls.length === 1 ? errorResponse(500) : okResponse();
  };
  const response = await fetchPollinationsImage(
    "https://image.pollinations.ai/prompt/a%20cat",
    stub as never
  );
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    "https://image.pollinations.ai/prompt/a%20cat",
    "https://image.pollinations.ai/prompt/a%20cat",
  ]);
});

test("fetchPollinationsImage returns the second failure when the retry also fails", async () => {
  let calls = 0;
  const stub = async () => {
    calls += 1;
    return errorResponse(502);
  };
  const response = await fetchPollinationsImage(
    "https://image.pollinations.ai/prompt/a%20cat",
    stub as never
  );
  // The route maps this to the honest "could not make this image"
  // error — the retry must not swallow or fake a success.
  assert.equal(response.status, 502);
  assert.equal(calls, 2);
});

test("fetchPollinationsImage retries once after a network throw", async () => {
  let calls = 0;
  const stub = async () => {
    calls += 1;
    if (calls === 1) throw new Error("fetch failed");
    return okResponse();
  };
  const response = await fetchPollinationsImage(
    "https://image.pollinations.ai/prompt/a%20cat",
    stub as never
  );
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test("fetchPollinationsImage throws the last error when both attempts throw", async () => {
  let calls = 0;
  const stub = async () => {
    calls += 1;
    throw new Error(`boom ${calls}`);
  };
  await assert.rejects(
    fetchPollinationsImage(
      "https://image.pollinations.ai/prompt/a%20cat",
      stub as never
    ),
    /boom 2/
  );
  assert.equal(calls, 2);
});

test("fetchPollinationsImage does NOT retry a rate-limit (402/429)", async () => {
  for (const status of [402, 429]) {
    let calls = 0;
    const stub = async () => {
      calls += 1;
      return errorResponse(status);
    };
    const response = await fetchPollinationsImage(
      "https://image.pollinations.ai/prompt/a%20cat",
      stub as never
    );
    // The route surfaces "busy — try again in Xs" at once; an
    // immediate retry could not succeed and would burn the lane.
    assert.equal(response.status, status);
    assert.equal(calls, 1);
  }
});

test("fetchPollinationsImage does NOT retry a timeout", async () => {
  let calls = 0;
  const stub = async () => {
    calls += 1;
    throw timeoutError();
  };
  await assert.rejects(
    fetchPollinationsImage(
      "https://image.pollinations.ai/prompt/a%20cat",
      stub as never
    ),
    (error: unknown) =>
      error instanceof Error && error.name === "TimeoutError"
  );
  // One attempt already spent the full 60 s budget; a second 60 s
  // attempt would outlive the function instead of answering
  // "took too long".
  assert.equal(calls, 1);
});
