/**
 * RAG — Gemini embeddings (768-dim, pinned by migration 0009).
 *
 * Model: `text-embedding-004`, dimension 768 — the `rag_chunks`
 * column is `vector(768)`, so the dimension is asserted on every
 * call: a wrong-length embedding throws instead of inserting a row
 * the database would reject (or, worse, silently store truncated).
 * Batching uses `batchEmbedContents` (one request per document's
 * chunks, up to 100 texts per call per the API).
 *
 * The model factory is injectable so tests can stub Gemini without a
 * key; routes omit it. Embeddings use the shared server key in v1
 * (no BYOK embedding path) — a failed embed fails that document's
 * ingestion, never the chat.
 */

import { GoogleGenerativeAI } from "@google/generative-ai";

export const RAG_EMBEDDING_MODEL = "text-embedding-004";
export const RAG_EMBEDDING_DIMENSIONS = 768;
/** Max texts per batchEmbedContents call. */
export const RAG_EMBED_BATCH_SIZE = 100;

export type RagEmbeddingModel = {
  embedContent: (
    text: string
  ) => Promise<{ embedding: { values: number[] } }>;
  batchEmbedContents?: (
    request: { requests: Array<{ content: { parts: Array<{ text: string }> } }> }
  ) => Promise<{ embeddings: Array<{ values: number[] }> }>;
};

export type RagEmbeddingModelFactory = (
  apiKey: string,
  modelName: string
) => RagEmbeddingModel;

const defaultModelFactory: RagEmbeddingModelFactory = (apiKey, modelName) => {
  const genAI = new GoogleGenerativeAI(apiKey);
  return genAI.getGenerativeModel({
    model: modelName,
  }) as unknown as RagEmbeddingModel;
};

function assertDimensions(values: number[], modelName: string): number[] {
  if (!Array.isArray(values) || values.length !== RAG_EMBEDDING_DIMENSIONS) {
    throw new Error(
      `${modelName} returned ${Array.isArray(values) ? values.length : "no"} dimensions, expected ${RAG_EMBEDDING_DIMENSIONS}.`
    );
  }
  return values;
}

/** Embed one query string. Returns the 768-dim vector. */
export async function embedQuery(
  apiKey: string | undefined,
  text: string,
  options: { modelFactory?: RagEmbeddingModelFactory } = {}
): Promise<number[]> {
  if (!apiKey) throw new Error("No Gemini API key is configured.");
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Text to embed must not be empty.");
  const factory = options.modelFactory ?? defaultModelFactory;
  const model = factory(apiKey, RAG_EMBEDDING_MODEL);
  const result = await model.embedContent(trimmed);
  return assertDimensions(result.embedding.values, RAG_EMBEDDING_MODEL);
}

/** Embed many chunk texts. Returns one 768-dim vector per input, in order. */
export async function embedTexts(
  apiKey: string | undefined,
  texts: string[],
  options: { modelFactory?: RagEmbeddingModelFactory } = {}
): Promise<number[][]> {
  if (!apiKey) throw new Error("No Gemini API key is configured.");
  if (texts.length === 0) return [];
  const factory = options.modelFactory ?? defaultModelFactory;
  const model = factory(apiKey, RAG_EMBEDDING_MODEL);

  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += RAG_EMBED_BATCH_SIZE) {
    const batch = texts.slice(i, i + RAG_EMBED_BATCH_SIZE);
    if (model.batchEmbedContents) {
      const result = await model.batchEmbedContents({
        requests: batch.map((text) => ({
          content: { parts: [{ text }] },
        })),
      });
      if (result.embeddings.length !== batch.length) {
        throw new Error(
          `${RAG_EMBEDDING_MODEL} returned ${result.embeddings.length} embeddings for ${batch.length} texts.`
        );
      }
      for (const embedding of result.embeddings) {
        vectors.push(
          assertDimensions(embedding.values, RAG_EMBEDDING_MODEL)
        );
      }
    } else {
      // Fallback for a factory without batch support (tests, older SDK).
      for (const text of batch) {
        const result = await model.embedContent(text);
        vectors.push(
          assertDimensions(result.embedding.values, RAG_EMBEDDING_MODEL)
        );
      }
    }
  }
  return vectors;
}
