/**
 * Gemini Live (experimental) — model + session constants.
 *
 * Primary model `gemini-3.8-live` is the model named in the research
 * report (§6); the fallback is `gemini-4-live`, the current stable
 * Live model per Google's own AI Studio model card
 * (https://aistudio.google.com/docs/models/gemini-4-live, verified
 * 2026-12-07): Gemini 4 Live replaces both `gemini-3.8-live` and
 * `gemini-3.8-live-extended-thinking`. It replaces the previous
 * fallback `gemini-3.1-flash-live-preview`, which Google lists as
 * "Legacy Live API preview" — both ids of the original pair were
 * verified against Google's provider pages 2026-12-04. The client
 * tries the primary first and falls back automatically, and reports
 * the failure honestly if both fail.
 *
 * NOTE: the primary is itself superseded by the same card — Google
 * says to change the model string from `gemini-3.8-live` to
 * `gemini-4-live` and omit `thinking_level` (or set MINIMAL). This
 * lane swaps ONLY the fallback, as the audit plan specifies;
 * whether the primary should also move is a follow-up decision.
 * No `thinking_level` is set anywhere in the Live token path
 * (`lib/live/token.ts`), so the migration note is already satisfied
 * for the fallback leg.
 *
 * Session limits (from the report §6 / Google docs): audio-only
 * sessions end after 15 minutes; each WebSocket connection lasts ~10
 * minutes; the ephemeral token below is minted for a single use and a
 * 60-second window to start the session.
 */

export const LIVE_MODEL_PRIMARY = "gemini-3.8-live";
export const LIVE_MODEL_FALLBACK = "gemini-4-live";

export const LIVE_MODELS = [LIVE_MODEL_PRIMARY, LIVE_MODEL_FALLBACK] as const;
export type LiveModelId = (typeof LIVE_MODELS)[number];

/** Audio sessions end after 15 minutes (Google's limit). */
export const LIVE_SESSION_CAP_MS = 15 * 60 * 1000;
export const LIVE_SESSION_CAP_SECONDS = 15 * 60;

export const LIVE_SYSTEM_INSTRUCTION =
  "You are ANVIX, a helpful voice assistant. Keep answers short and spoken — one or two sentences unless the user asks for detail. If you do not know something, say so.";

export function isLiveModelId(value: unknown): value is LiveModelId {
  return (
    typeof value === "string" &&
    (LIVE_MODELS as readonly string[]).includes(value)
  );
}
