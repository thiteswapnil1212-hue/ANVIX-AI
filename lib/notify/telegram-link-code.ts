import type { SupabaseClient } from "@supabase/supabase-js";
import { tryRpc } from "../supabase/rpc-fallback.ts";

/**
 * Mint one Telegram link code (migration 0040 dual-path).
 *
 * `mint_telegram_link_code` RPC first — after 0040 the owner
 * cannot insert into telegram_link_codes directly; the RPC forces
 * user_id = auth.uid(), a 10-minute expiry, and unused. The legacy
 * insert runs only while the function does not exist.
 *
 * Error passthrough is deliberate: a code collision still surfaces
 * as Postgres 23505 and a missing table as its original error, so
 * the route's existing retry / not-set-up branches keep working
 * unchanged on both paths.
 */
export async function mintTelegramLinkCode(
  client: SupabaseClient,
  input: { userId: string; code: string; expiresAt: string }
): Promise<
  | { ok: true; expiresAt: string }
  | { ok: false; error: unknown }
> {
  const rpc = await tryRpc(client, "mint_telegram_link_code", {
    p_code: input.code,
  });
  if (rpc.ok) {
    return {
      ok: true,
      expiresAt:
        typeof rpc.data === "string" ? rpc.data : input.expiresAt,
    };
  }
  if (!rpc.notFound) return { ok: false, error: rpc.error };

  const { error } = await client.from("telegram_link_codes").insert({
    code: input.code,
    user_id: input.userId,
    expires_at: input.expiresAt,
  });
  if (error) return { ok: false, error };
  return { ok: true, expiresAt: input.expiresAt };
}
