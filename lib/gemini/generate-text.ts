/**
 * One short non-streaming Gemini answer — for server jobs that need a
 * single piece of text, not a chat stream (scheduled-task runs,
 * follow-up suggestions). NOT a chat path: no grounding tools, no
 * thinking block, no loop, no Groq.
 *
 * Chain: Flash-Lite first (`CHAT_MODEL_ID`), 3.8 Flash fallback
 * (`DEEP_MODEL_ID`) — the same two models the chat route falls back
 * across, one attempt each, 30 s per attempt. A failure on both
 * throws; callers decide how to surface it (a scheduled run logs and
 * moves on; a follow-up request returns no chips).
 *
 * The model factory is injectable so tests can stub Gemini without a
 * key; routes omit it and get the real `GoogleGenerativeAI` client.
 * Follows the `generateProjectTextWithFallback` shape in
 * `./fallback.ts` (same `generateContent` → `response.text()` call,
 * same timeout-race helper shape).
 */

import { GoogleGenerativeAI } from "@google/generative-ai";

import { CHAT_MODEL_ID, DEEP_MODEL_ID } from "./model-config.ts";

export const GENERATE_TEXT_TIMEOUT_MS = 30_000;

/** Models tried in order. Lite first — these jobs are short. */
export const GENERATE_TEXT_MODEL_CHAIN = [
  CHAT_MODEL_ID,
  DEEP_MODEL_ID,
] as const;

export type GenerateTextModel = {
  generateContent: (
    prompt: string
  ) => Promise<{ response: { text: () => string } }>;
};

export type GenerateTextModelFactory = (
  apiKey: string,
  modelName: string
) => GenerateTextModel;

const defaultModelFactory: GenerateTextModelFactory = (apiKey, modelName) => {
  const genAI = new GoogleGenerativeAI(apiKey);
  return genAI.getGenerativeModel({
    model: modelName,
    generationConfig: { maxOutputTokens: 2048 },
  }) as unknown as GenerateTextModel;
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error("Gemini request timed out")),
      timeoutMs
    );
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}

export interface GenerateTextOptions {
  /** Extra instruction prepended to the prompt (system-style). */
  systemInstruction?: string;
  /** Test seam: override the model factory. Routes omit it. */
  modelFactory?: GenerateTextModelFactory;
  /** Test seam: per-attempt timeout. Routes omit it. */
  timeoutMs?: number;
}

/**
 * Returns the trimmed answer text, or throws when both models fail
 * (or the prompt is empty / no API key is supplied). Never returns
 * an empty string on success — an empty reply counts as a failure
 * and falls through to the next model.
 */
export async function generateShortText(
  apiKey: string | undefined,
  prompt: string,
  options: GenerateTextOptions = {}
): Promise<string> {
  if (!apiKey) {
    throw new Error("No Gemini API key is configured.");
  }
  const trimmed = prompt.trim();
  if (!trimmed) {
    throw new Error("Prompt must not be empty.");
  }
  const factory = options.modelFactory ?? defaultModelFactory;
  const timeoutMs = options.timeoutMs ?? GENERATE_TEXT_TIMEOUT_MS;
  const fullPrompt = options.systemInstruction
    ? `${options.systemInstruction}\n\n${trimmed}`
    : trimmed;

  let lastError: unknown = null;
  for (const modelName of GENERATE_TEXT_MODEL_CHAIN) {
    try {
      const model = factory(apiKey, modelName);
      const result = await withTimeout(
        model.generateContent(fullPrompt),
        timeoutMs
      );
      const text = result.response.text().trim();
      if (!text) {
        lastError = new Error(`${modelName} returned an empty response.`);
        continue;
      }
      return text;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Gemini request failed on all models.");
}
