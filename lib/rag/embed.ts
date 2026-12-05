/**
 * RAG — Gemini embeddings (768-dim, pinned by migration 0009).
 *
 * Model: `gemini-embedding-001` via the `@google/genai` SDK, dimension
 * 768 — the `rag_chunks` column is `vector(768)`, so the dimension is
 * asserted on every call: a wrong-length embedding throws instead of
 * inserting a row the database would reject (or, worse, silently store
 * truncated). `outputDimensionality: 768` is set explicitly because
 * 001 defaults to 3072 dims.
 *
 * The retired `text-embedding-004` (shut down 2026-01-14, 404 on every
 * call) was replaced 2026-12-05 — see qa-q0-diagnosis §1. Do NOT use
 * `gemini-embedding-2` here: it aggregates multiple inputs into ONE
 * embedding, breaking the one-vector-per-chunk contract below.
 *
 * Batching uses one `embedContent` call per batch of up to 100 texts
 * (one embedding per content, in order). `taskType` is
 * `RETRIEVAL_DOCUMENT` on ingest and `RETRIEVAL_QUERY` on query.
 *
 * The client factory is injectable so tests can stub Gemini without a
 * key; routes omit it. Embeddings use the shared server key in v1
 * (no BYOK embedding path) — a failed embed fails that document's
 * ingestion, never the chat.
 */

import { GoogleGenAI } from "@google/genai";

export const RAG_EMBEDDING_MODEL = "gemini-embedding-001";
export const RAG_EMBEDDING_DIMENSIONS = 768;
/** Max contents per embedContent call. */
export const RAG_EMBED_BATCH_SIZE = 100;

export type RagEmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

/** Minimal surface of the @google/genai client this module needs. */
export type RagEmbeddingClient = {
  embedContent: (request: {
    contents: string[];
    taskType: RagEmbeddingTaskType;
  }) => Promise<{ embeddings: Array<{ values: number[] }> }>;
};

export type RagEmbeddingClientFactory = (
  apiKey: string
) => RagEmbeddingClient;

const defaultClientFactory: RagEmbeddingClientFactory = (apiKey) => {
  const ai = new GoogleGenAI({ apiKey });
  return {
    embedContent: async ({ contents, taskType }) => {
      const response = await ai.models.embedContent({
        model: RAG_EMBEDDING_MODEL,
        contents,
        config: {
          outputDimensionality: RAG_EMBEDDING_DIMENSIONS,
          taskType,
        },
      });
      return {
        embeddings: (response.embeddings ?? []).map((embedding) => ({
          values: embedding.values ?? [],
        })),
      };
    },
  };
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
  options: { clientFactory?: RagEmbeddingClientFactory } = {}
): Promise<number[]> {
  if (!apiKey) throw new Error("No Gemini API key is configured.");
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Text to embed must not be empty.");
  const factory = options.clientFactory ?? defaultClientFactory;
  const client = factory(apiKey);
  const result = await client.embedContent({
    contents: [trimmed],
    taskType: "RETRIEVAL_QUERY",
  });
  if (result.embeddings.length !== 1) {
    throw new Error(
      `${RAG_EMBEDDING_MODEL} returned ${result.embeddings.length} embeddings for 1 text.`
    );
  }
  return assertDimensions(result.embeddings[0].values, RAG_EMBEDDING_MODEL);
}

/** Embed many chunk texts. Returns one 768-dim vector per input, in order. */
export async function embedTexts(
  apiKey: string | undefined,
  texts: string[],
  options: { clientFactory?: RagEmbeddingClientFactory } = {}
): Promise<number[][]> {
  if (!apiKey) throw new Error("No Gemini API key is configured.");
  if (texts.length === 0) return [];
  const factory = options.clientFactory ?? defaultClientFactory;
  const client = factory(apiKey);

  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += RAG_EMBED_BATCH_SIZE) {
    const batch = texts.slice(i, i + RAG_EMBED_BATCH_SIZE);
    const result = await client.embedContent({
      contents: batch,
      taskType: "RETRIEVAL_DOCUMENT",
    });
    if (result.embeddings.length !== batch.length) {
      throw new Error(
        `${RAG_EMBEDDING_MODEL} returned ${result.embeddings.length} embeddings for ${batch.length} texts.`
      );
    }
    for (const embedding of result.embeddings) {
      vectors.push(assertDimensions(embedding.values, RAG_EMBEDDING_MODEL));
    }
  }
  return vectors;
}
