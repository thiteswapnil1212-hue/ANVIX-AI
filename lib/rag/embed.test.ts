import test from "node:test";
import assert from "node:assert/strict";

import { embedQuery, embedTexts, RAG_EMBEDDING_DIMENSIONS } from "./embed.ts";

const VECTOR_768 = Array.from({ length: 768 }, (_, i) => i / 768);

function stubFactory(vectors: number[][] | Error) {
  return () => ({
    embedContent: async () => {
      if (vectors instanceof Error) throw vectors;
      return { embedding: { values: vectors[0] } };
    },
    batchEmbedContents: async (request: {
      requests: Array<{ content: { parts: Array<{ text: string }> } }>;
    }) => {
      if (vectors instanceof Error) throw vectors;
      return {
        embeddings: request.requests.map((_, i) => ({
          values: vectors[i % vectors.length],
        })),
      };
    },
  });
}

test("embedQuery returns a 768-dim vector", async () => {
  const vector = await embedQuery("key", "hello world", {
    modelFactory: stubFactory([VECTOR_768]),
  });
  assert.equal(vector.length, RAG_EMBEDDING_DIMENSIONS);
  assert.equal(vector[0], VECTOR_768[0]);
});

test("embedQuery throws when the model returns the wrong dimensions", async () => {
  await assert.rejects(
    embedQuery("key", "hello", {
      modelFactory: stubFactory([[1, 2, 3]]),
    }),
    /expected 768/
  );
});

test("embedQuery throws without a key or with empty text", async () => {
  await assert.rejects(embedQuery(undefined, "hello"), /API key/);
  await assert.rejects(
    embedQuery("key", "   ", { modelFactory: stubFactory([VECTOR_768]) }),
    /empty/
  );
});

test("embedTexts returns one vector per text, in order", async () => {
  const first = VECTOR_768;
  const second = VECTOR_768.map((v) => 1 - v);
  const vectors = await embedTexts("key", ["one", "two"], {
    modelFactory: stubFactory([first, second]),
  });
  assert.equal(vectors.length, 2);
  assert.equal(vectors[0][1], first[1]);
  assert.equal(vectors[1][1], second[1]);
});

test("embedTexts returns [] for no texts and throws when the batch count mismatches", async () => {
  assert.deepEqual(
    await embedTexts("key", [], { modelFactory: stubFactory([VECTOR_768]) }),
    []
  );
  const mismatched = () => ({
    embedContent: async () => ({ embedding: { values: VECTOR_768 } }),
    batchEmbedContents: async () => ({ embeddings: [] }),
  });
  await assert.rejects(
    embedTexts("key", ["one"], { modelFactory: mismatched }),
    /returned 0 embeddings for 1 texts/
  );
});
