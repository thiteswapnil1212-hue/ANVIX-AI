
import { CHAT_MODEL_ID, DEEP_MODEL_ID } from "./gemini/model-config.ts";
import { GROQ_DEEP_MODEL_CHAIN } from "./groq/config.ts";

export type ChatModel = {
  id: string;
  name: string;
  provider: string;
  locked: boolean;
  apiModelId: string | null;
};

/** Display names for the Groq Deep-chain cards (ids are the chain's). */
const GROQ_DEEP_CARD_NAMES: Record<string, string> = {
  "openai/gpt-oss-120b": "GPT-OSS 120B",
  "qwen/qwen3.8-27b": "Qwen 3.8 27B",
  "openai/gpt-oss-20b": "GPT-OSS 20B",
};

export const CHAT_MODELS: ChatModel[] = [
  {
    id: CHAT_MODEL_ID,
    name: "Gemini 3.5 Flash-Lite",
    provider: "Google Gemini",
    locked: false,
    apiModelId: CHAT_MODEL_ID,
  },
  // Smart/Deep primary (DEEP_MODEL_ID, model-config.ts:42). Ready: it
  // needs no config flag — it is always the Smart/Deep primary, on the
  // same shared key as Lite. P4: the Model Guide used to list only Lite
  // as Ready while Smart/Deep actually answered with this model.
  {
    id: DEEP_MODEL_ID,
    name: "Gemini 3.8 Flash",
    provider: "Google Gemini",
    locked: false,
    apiModelId: DEEP_MODEL_ID,
  },
  // Groq Deep chain — Ready only when GROQ_API_KEY is configured
  // on the server. The client learns that from GET /api/models
  // (a boolean only, never the key) and applies it with
  // `resolveChatModels` below (P2-22) — the static list stays
  // Locked by default, so a server without the flag still shows
  // the honest state. Ids come from GROQ_DEEP_MODEL_CHAIN (the
  // single source); the names below are display-only.
  ...GROQ_DEEP_MODEL_CHAIN.map((id): ChatModel => ({
    id,
    name: GROQ_DEEP_CARD_NAMES[id] ?? id,
    provider: "Groq",
    locked: true,
    apiModelId: null,
  })),
  // Locked models — not connected to an API yet.
  //
  // P2-24 (verified 2026-12-04 against the providers' own model
  // lists): `gpt-4.1`, `gpt-4o` and `o3` ARE real OpenAI API model
  // ids (developers.openai.com/api/docs/models/all) — all three now
  // listed Deprecated there (o3 succeeded by GPT-5), but the ids
  // themselves are genuine, so they stay. The other seven had no
  // verifiable provider id: Anthropic's ids are versioned
  // (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`,
  // platform.claude.com/docs/en/models/overview) — no bare
  // `claude-opus` / `claude-sonnet` / `claude-haiku` exists;
  // DeepSeek retired `deepseek-chat` / `deepseek-reasoner` on
  // 2026-07-24 (current ids `deepseek-flash` / `deepseek-v4-pro`);
  // xAI's current ids are versioned (`grok-4.7`, `grok-4.3`,
  // `grok-4.1-fast`, ...) — no bare `grok` / `grok-fast` exists.
  // Those seven cards therefore carry a `-family` key, NOT a
  // provider model id: family only, never a fabricated-looking id.
  // `apiModelId` stays null for every locked card, so no id here
  // can ever be sent to a provider.
  {
    id: "gpt-4.1",
    name: "GPT-4.1",
    provider: "OpenAI",
    locked: true,
    apiModelId: null,
  },
  {
    id: "gpt-4o",
    name: "GPT-4o",
    provider: "OpenAI",
    locked: true,
    apiModelId: null,
  },
  {
    id: "o3",
    name: "OpenAI o3",
    provider: "OpenAI",
    locked: true,
    apiModelId: null,
  },
  {
    id: "claude-opus-family",
    name: "Claude Opus",
    provider: "Anthropic Claude",
    locked: true,
    apiModelId: null,
  },
  {
    id: "claude-sonnet-family",
    name: "Claude Sonnet",
    provider: "Anthropic Claude",
    locked: true,
    apiModelId: null,
  },
  {
    id: "claude-haiku-family",
    name: "Claude Haiku",
    provider: "Anthropic Claude",
    locked: true,
    apiModelId: null,
  },
  {
    id: "deepseek-chat-family",
    name: "DeepSeek Chat",
    provider: "DeepSeek",
    locked: true,
    apiModelId: null,
  },
  {
    id: "deepseek-reasoner-family",
    name: "DeepSeek Reasoner",
    provider: "DeepSeek",
    locked: true,
    apiModelId: null,
  },
  {
    id: "grok-family",
    name: "Grok",
    provider: "xAI",
    locked: true,
    apiModelId: null,
  },
  {
    id: "grok-fast-family",
    name: "Grok Fast",
    provider: "xAI",
    locked: true,
    apiModelId: null,
  },
];

/**
 * Resolve the model list for the Model Guide, given whether a Groq
 * key is configured server-side (P2-22). The static CHAT_MODELS
 * stays Locked for Groq (a server without the flag must not claim
 * Ready); when the flag is true the Groq chain cards unlock with
 * their chain id as apiModelId, so the Guide's availability check
 * shows them Ready. CHAT_API_MODEL_IDS is unaffected — it only
 * admits Google Gemini models — so a Groq id can never leak into
 * /api/generate's model allow-list.
 */
export function resolveChatModels(groqConfigured: boolean): ChatModel[] {
  if (!groqConfigured) return CHAT_MODELS;
  return CHAT_MODELS.map((model) =>
    model.provider === "Groq"
      ? { ...model, locked: false, apiModelId: model.id }
      : model
  );
}

export const DEFAULT_CHAT_MODEL_ID = CHAT_MODEL_ID;

export const CHAT_API_MODEL_IDS = new Set(
  CHAT_MODELS.filter(
    (model) =>
      model.provider === "Google Gemini" &&
      !model.locked &&
      model.apiModelId !== null
  ).map((model) => model.id)
);

export function getChatModel(modelId: string) {
  return CHAT_MODELS.find((model) => model.id === modelId);
}