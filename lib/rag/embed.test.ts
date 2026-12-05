import test from "node:test";
import assert from "node:assert/strict";

import {
  embedQuery,
  embedTexts,
  RAG_EMBEDDING_DIMENSIONS,
  RAG_EMBEDDING_MODEL,
} from "./embed.ts";

const VECTOR_768 = Array.from({ length: 768 }, (_, i) => i / 768);
/** gemini-embedding-001's default dimension without outputDimensionality. */
const VECTOR_3072 = Array.from({ length: 3072 }, (_, i) => i / 3072);

type SeenCall = { contents: string[]; taskType: string };

function stubClientFactory(vectors: number[][] | Error, seen?: SeenCall[]) {
  return () => ({
    embedContent: async (request: {
      contents: string[];
      taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";
    }) => {
      seen?.push({ contents: request.contents, taskType: request.taskType });
      if (vectors instanceof Error) throw vectors;
      return {
        embeddings: request.contents.map((_, i) => ({
          values: vectors[i % vectors.length],
        })),
      };
    },
  });
}

test("embedQuery returns a 768-dim vector", async () => {
  const vector = await embedQuery("key", "hello world", {
    clientFactory: stubClientFactory([VECTOR_768]),
  });
  assert.equal(vector.length, RAG_EMBEDDING_DIMENSIONS);
  assert.equal(vector[0], VECTOR_768[0]);
});

test("embedQuery uses RETRIEVAL_QUERY task type", async () => {
  const seen: SeenCall[] = [];
  await embedQuery("key", "hello", {
    clientFactory: stubClientFactory([VECTOR_768], seen),
  });
  assert.deepEqual(seen, [
    { contents: ["hello"], taskType: "RETRIEVAL_QUERY" },
  ]);
});

test("embedQuery throws when the model returns the wrong dimensions", async () => {
  await assert.rejects(
    embedQuery("key", "hello", {
      clientFactory: stubClientFactory([[1, 2, 3]]),
    }),
    /expected 768/
  );
});

test("embedQuery rejects a 3072-dim vector (gemini-embedding-001 default without outputDimensionality)", async () => {
  await assert.rejects(
    embedQuery("key", "hello", {
      clientFactory: stubClientFactory([VECTOR_3072]),
    }),
    new RegExp(
      `${RAG_EMBEDDING_MODEL} returned 3072 dimensions, expected 768`
    )
  );
});

test("embedQuery throws without a key or with empty text", async () => {
  await assert.rejects(embedQuery(undefined, "hello"), /API key/);
  await assert.rejects(
    embedQuery("key", "   ", { clientFactory: stubClientFactory([VECTOR_768]) }),
    /empty/
  );
});

test("embedTexts returns one vector per text, in order", async () => {
  const first = VECTOR_768;
  const second = VECTOR_768.map((v) => 1 - v);
  const vectors = await embedTexts("key", ["one", "two"], {
    clientFactory: stubClientFactory([first, second]),
  });
  assert.equal(vectors.length, 2);
  assert.equal(vectors[0][1], first[1]);
  assert.equal(vectors[1][1], second[1]);
});

test("embedTexts sends one call per batch with RETRIEVAL_DOCUMENT task type", async () => {
  const seen: SeenCall[] = [];
  await embedTexts("key", ["one", "two"], {
    clientFactory: stubClientFactory([VECTOR_768], seen),
  });
  assert.deepEqual(seen, [
    { contents: ["one", "two"], taskType: "RETRIEVAL_DOCUMENT" },
  ]);
});

test("embedTexts returns [] for no texts and throws when the batch count mismatches", async () => {
  assert.deepEqual(
    await embedTexts("key", [], { clientFactory: stubClientFactory([VECTOR_768]) }),
    []
  );
  const mismatched = () => ({
    embedContent: async () => ({ embeddings: [] }),
  });
  await assert.rejects(
    embedTexts("key", ["one"], { clientFactory: mismatched }),
    /returned 0 embeddings for 1 texts/
  );
});

test("embedTexts throws when a chunk embedding is not 768-dim", async () => {
  await assert.rejects(
    embedTexts("key", ["one"], {
      clientFactory: stubClientFactory([VECTOR_3072]),
    }),
    /expected 768/
  );
});
