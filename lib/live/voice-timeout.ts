/**
 * F1 (2026-12-03) — Live voice timeouts.
 *
 * `ai.live.connect()` has no built-in timeout and the token fetch had
 * neither a timeout nor a catch: a stalled Live connect left the
 * button stuck on "Starting voice chat…" forever, and a throwing
 * token fetch escaped `startSession` past every `releaseMic()` —
 * state stuck at "starting" with the mic held and no session. The
 * 2026-12-01 live result is that Live cannot connect for this API
 * key, so the failure path is the path users actually hit: it must
 * be fast and honest, never a hang.
 *
 * - `LIVE_CONNECT_TIMEOUT_MS` (20s): the ephemeral token allows 60s
 *   to start the session, so a 20s primary attempt + one 20s
 *   fallback attempt still fit inside a single token window.
 * - `LIVE_TOKEN_TIMEOUT_MS` (15s): `POST /api/live/token` fetch —
 *   same `AbortSignal.timeout` pattern as `lib/byok/client.ts`.
 */

/** A Live WebSocket connect gets 20s before it counts as failed. */
export const LIVE_CONNECT_TIMEOUT_MS = 20_000;

/** The ephemeral-token fetch gets 15s before it counts as failed. */
export const LIVE_TOKEN_TIMEOUT_MS = 15_000;

/**
 * Race a promise against a timer. Resolves/rejects with the
 * promise's own outcome when it settles first; rejects with
 * `message` when the timer wins. The timer is cleared on settle
 * either way. (Same shape as the local `withTimeout` helpers in
 * `lib/agent/agent.ts` and `lib/gemini/generate-text.ts`, exported
 * here so the voice button — and its tests — can share it.)
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}
