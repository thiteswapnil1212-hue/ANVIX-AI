import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Dual-path RPC helper for migration 0040 (audit 2026-12-31).
 *
 * 0040 adds narrow SECURITY DEFINER RPCs and revokes the direct
 * column access the legacy queries use. Code must work both before
 * the migration is applied (RPC does not exist yet) and after
 * (legacy query is revoked), with no deploy-order flag day:
 *
 *   1. Try the RPC first.
 *   2. Fall back to the legacy query ONLY when the function itself
 *      is missing (PostgREST PGRST202 / Postgres 42883). Any other
 *      error — permission denied, constraint, network — is a real
 *      failure and must NOT fall back: after 0040 the legacy path
 *      is revoked on purpose, and retrying it would either fail
 *      anyway or, worse, succeed through a path the migration
 *      meant to close.
 *
 * A client without an `rpc` method (unit-test fakes) counts as
 * function-not-found so legacy fakes keep exercising the old path.
 */

export function isFunctionNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  const code = typeof record.code === "string" ? record.code : "";
  if (code === "PGRST202" || code === "42883") return true;
  const message =
    typeof record.message === "string" ? record.message.toLowerCase() : "";
  return (
    message.includes("could not find the function") ||
    (message.includes("function") && message.includes("does not exist"))
  );
}

export type RpcAttempt =
  | { ok: true; data: unknown }
  | { ok: false; notFound: boolean; error: unknown };

/** Call an RPC, classifying a missing function for dual-path use. */
export async function tryRpc(
  client: SupabaseClient,
  name: string,
  args: Record<string, unknown> = {}
): Promise<RpcAttempt> {
  if (typeof client.rpc !== "function") {
    return { ok: false, notFound: true, error: null };
  }
  try {
    const { data, error } = await client.rpc(name, args);
    if (error) {
      return { ok: false, notFound: isFunctionNotFoundError(error), error };
    }
    return { ok: true, data };
  } catch (error) {
    return { ok: false, notFound: isFunctionNotFoundError(error), error };
  }
}
