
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
  // Groq Deep chain — Locked (P4 option (b)): Ready only when
  // GROQ_API_KEY is configured on the server, which the client cannot
  // know without a server flag, so the cards stay Locked with the note
  // in their descriptions. Ids come from GROQ_DEEP_MODEL_CHAIN (the
  // single source); the names below are display-only.
  ...GROQ_DEEP_MODEL_CHAIN.map((id): ChatModel => ({
    id,
    name: GROQ_DEEP_CARD_NAMES[id] ?? id,
    provider: "Groq",
    locked: true,
    apiModelId: null,
  })),
  // Locked models — not connected to an API yet.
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
    id: "claude-opus",
    name: "Claude Opus",
    provider: "Anthropic Claude",
    locked: true,
    apiModelId: null,
  },
  {
    id: "claude-sonnet",
    name: "Claude Sonnet",
    provider: "Anthropic Claude",
    locked: true,
    apiModelId: null,
  },
  {
    id: "claude-haiku",
    name: "Claude Haiku",
    provider: "Anthropic Claude",
    locked: true,
    apiModelId: null,
  },
  {
    id: "deepseek-chat",
    name: "DeepSeek Chat",
    provider: "DeepSeek",
    locked: true,
    apiModelId: null,
  },
  {
    id: "deepseek-reasoner",
    name: "DeepSeek Reasoner",
    provider: "DeepSeek",
    locked: true,
    apiModelId: null,
  },
  {
    id: "grok",
    name: "Grok",
    provider: "xAI",
    locked: true,
    apiModelId: null,
  },
  {
    id: "grok-fast",
    name: "Grok Fast",
    provider: "xAI",
    locked: true,
    apiModelId: null,
  },
];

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