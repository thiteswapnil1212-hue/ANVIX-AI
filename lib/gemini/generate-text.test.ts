import test from "node:test";
import assert from "node:assert/strict";

import { generateShortText, type GenerateTextModelFactory } from "./generate-text.ts";

function stubFactory(
  behaviour: Record<string, string | Error>
): GenerateTextModelFactory {
  return (_apiKey, modelName) => ({
    generateContent: async () => {
      const result = behaviour[modelName];
      if (result instanceof Error) throw result;
      return { response: { text: () => result ?? "" } };
    },
  });
}

test("generateShortText returns the Lite answer and never calls the fallback", async () => {
  const calls: string[] = [];
  const text = await generateShortText("key", "hello", {
    modelFactory: (apiKey, modelName) => {
      calls.push(modelName);
      return {
        generateContent: async () => ({
          response: { text: () => "lite answer" },
        }),
      };
    },
  });
  assert.equal(text, "lite answer");
  assert.deepEqual(calls, ["gemini-3.5-flash-lite"]);
});

test("generateShortText falls back to 3.8 Flash when Lite fails", async () => {
  const text = await generateShortText("key", "hello", {
    modelFactory: stubFactory({
      "gemini-3.5-flash-lite": new Error("lite down"),
      "gemini-3.8-flash": "flash answer",
    }),
  });
  assert.equal(text, "flash answer");
});

test("generateShortText treats an empty Lite reply as a failure and falls back", async () => {
  const text = await generateShortText("key", "hello", {
    modelFactory: stubFactory({
      "gemini-3.5-flash-lite": "   ",
      "gemini-3.8-flash": "real answer",
    }),
  });
  assert.equal(text, "real answer");
});

test("generateShortText throws when both models fail", async () => {
  await assert.rejects(
    generateShortText("key", "hello", {
      modelFactory: stubFactory({
        "gemini-3.5-flash-lite": new Error("lite down"),
        "gemini-3.8-flash": new Error("flash down"),
      }),
    }),
    /flash down/
  );
});

test("generateShortText throws without a key or with an empty prompt", async () => {
  await assert.rejects(generateShortText(undefined, "hello"), /API key/);
  await assert.rejects(generateShortText("key", "   "), /empty/);
});
