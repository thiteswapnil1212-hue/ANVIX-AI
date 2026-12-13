/**
 * H-31: one config source for limits that UI copy presents as facts.
 * Client-safe (no node imports), so panels render these values
 * instead of hardcoding them in sentences; the backend modules
 * import the same constants, so copy cannot drift from behaviour.
 *
 * Sources of truth (values unchanged by this move):
 * - API key limits: formerly lib/api-keys.ts
 *   (DEFAULT_RATE_LIMIT_PER_MIN / DEFAULT_DAILY_CAP).
 * - Memory cadence: formerly lib/memory.ts
 *   (MEMORY_EXTRACTION_EVERY_N_USER_TURNS).
 * - RAG caps: formerly app/api/rag/documents/route.ts
 *   (MAX_RAG_DOCUMENTS_PER_USER / MAX_RAG_FILE_BYTES /
 *   ALLOWED_RAG_EXTENSIONS).
 * - The auth "Included" model name is NOT here: it renders from the
 *   model catalogue (lib/chat-models.ts CHAT_MODELS), which is the
 *   single source for model names.
 */
export const API_KEY_RATE_LIMIT_PER_MIN = 30;
export const API_KEY_DAILY_CAP = 100;
export const MEMORY_EXTRACTION_EVERY_N_USER_TURNS = 6;
export const RAG_MAX_DOCUMENTS_PER_USER = 10;
export const RAG_MAX_FILE_BYTES = 1 * 1024 * 1024;
export const RAG_MAX_FILE_MB = RAG_MAX_FILE_BYTES / (1024 * 1024);
export const RAG_ALLOWED_EXTENSIONS = [".txt", ".md"] as const;
