import type { SupabaseClient } from "@supabase/supabase-js";
import { tryRpc } from "../supabase/rpc-fallback.ts";

/**
 * Store a user's encrypted BYOK key (migration 0040 dual-path).
 *
 * `save_own_byok_key` RPC first — after 0040 the owner cannot
 * write encrypted_key/is_valid/last_validated_at directly. The
 * legacy upsert runs only while the function does not exist.
 * The route keeps owning validation/encryption; this helper is
 * only the storage switch, so the route swap is one call.
 */
export async function saveOwnByokKey(
  client: SupabaseClient,
  input: {
    userId: string;
    provider: "gemini" | "groq" | "openrouter";
    encryptedKey: string;
    keyHint: string;
  }
): Promise<{ ok: boolean; error: unknown }> {
  const rpc = await tryRpc(client, "save_own_byok_key", {
    p_provider: input.provider,
    p_encrypted_key: input.encryptedKey,
    p_key_hint: input.keyHint,
  });
  if (rpc.ok) {
    return rpc.data === true
      ? { ok: true, error: null }
      : { ok: false, error: new Error("save_own_byok_key refused") };
  }
  if (!rpc.notFound) return { ok: false, error: rpc.error };

  const now = new Date().toISOString();
  const { error } = await client.from("user_api_keys").upsert(
    {
      user_id: input.userId,
      provider: input.provider,
      encrypted_key: input.encryptedKey,
      key_hint: input.keyHint,
      is_valid: true,
      last_validated_at: now,
      updated_at: now,
    },
    { onConflict: "user_id,provider" }
  );
  return { ok: !error, error: error ?? null };
}
