import type { SupabaseClient } from "@supabase/supabase-js";
import { tryRpc } from "../supabase/rpc-fallback.ts";
import { decryptToken, encryptToken } from "./crypto.ts";
import {
  refreshAccessTokenDetailed,
  type GoogleOAuthConfig,
  type GoogleTokens,
} from "./oauth.ts";

/**
 * Google Calendar connection storage (Supabase `google_connections`).
 *
 * Tokens are AES-256-GCM encrypted before they reach the table and
 * decrypted only inside server routes. A row whose tokens cannot be
 * decrypted (wrong/rotated encryption key, corrupt data) is treated as
 * "not connected" — the user reconnects, the route never crashes.
 *
 * All functions tolerate a missing table (e.g. the SQL in
 * `supabase/migrations/0001_base.sql` was never run): they return null / false and the
 * routes answer with an honest "not set up yet" message instead of a 500.
 */

export interface StoredGoogleConnection {
  refreshToken: string;
  accessToken: string | null;
  accessTokenExpiresAt: number | null;
  scope: string;
}

interface ConnectionRow {
  encrypted_refresh_token: string | null;
  encrypted_access_token: string | null;
  access_token_expires_at: string | null;
  scope: string | null;
}

const TABLE = "google_connections";

/**
 * Persist (insert or replace) a user's Google tokens, encrypted.
 *
 * Migration 0040 dual-path: `save_own_google_connection` RPC first
 * (direct ciphertext writes are revoked there), legacy upsert only
 * while the function does not exist. The RPC binds the row to
 * auth.uid(), so a service-role client (auth.uid() is null) must
 * pass `{ serviceRole: true }` to write directly — service-role
 * bypasses the column revokes, and the caller has already verified
 * `userId` out of band (the OAuth callback's signed state).
 */
export async function saveGoogleConnection(
  client: SupabaseClient,
  userId: string,
  tokens: GoogleTokens,
  options: { serviceRole?: boolean } = {}
): Promise<boolean> {
  if (!tokens.refreshToken) return false;
  let encryptedRefresh: string;
  let encryptedAccess: string | null = null;
  try {
    encryptedRefresh = encryptToken(tokens.refreshToken);
    if (tokens.accessToken) {
      encryptedAccess = encryptToken(tokens.accessToken);
    }
  } catch {
    // Encryption key not configured — refuse to store plaintext.
    return false;
  }

  const expiresAt = new Date(tokens.expiresAt).toISOString();
  if (!options.serviceRole) {
    const rpc = await tryRpc(client, "save_own_google_connection", {
      p_encrypted_refresh_token: encryptedRefresh,
      p_encrypted_access_token: encryptedAccess,
      p_access_token_expires_at: expiresAt,
      p_scope: tokens.scope,
    });
    if (rpc.ok) return rpc.data === true;
    if (!rpc.notFound) return false;
  }

  const { error } = await client.from(TABLE).upsert({
    user_id: userId,
    provider: "google",
    encrypted_refresh_token: encryptedRefresh,
    encrypted_access_token: encryptedAccess,
    access_token_expires_at: expiresAt,
    scope: tokens.scope,
    updated_at: new Date().toISOString(),
  });
  return !error;
}

/**
 * Load and decrypt a user's connection, or null when not
 * connected. Migration 0040 dual-path: `get_own_google_connection`
 * RPC first (ciphertext SELECT is revoked there), legacy select
 * only while the function does not exist. An RPC answer of zero
 * rows means not connected — never a legacy retry.
 */
export async function loadGoogleConnection(
  client: SupabaseClient,
  userId: string
): Promise<StoredGoogleConnection | null> {
  let row: ConnectionRow | null = null;
  const rpc = await tryRpc(client, "get_own_google_connection");
  if (rpc.ok) {
    const rows = Array.isArray(rpc.data) ? rpc.data : [];
    row = (rows[0] as ConnectionRow | undefined) ?? null;
    if (!row) return null;
  } else if (rpc.notFound) {
    const { data, error } = await client
      .from(TABLE)
      .select(
        "encrypted_refresh_token, encrypted_access_token, access_token_expires_at, scope"
      )
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return null;
    row = data as ConnectionRow;
  } else {
    return null;
  }
  if (!row.encrypted_refresh_token) return null;

  let refreshToken: string | null;
  let accessToken: string | null = null;
  try {
    refreshToken = decryptToken(row.encrypted_refresh_token);
    if (row.encrypted_access_token) {
      accessToken = decryptToken(row.encrypted_access_token);
    }
  } catch {
    return null;
  }
  if (!refreshToken) return null;

  return {
    refreshToken,
    accessToken,
    accessTokenExpiresAt: row.access_token_expires_at
      ? new Date(row.access_token_expires_at).getTime()
      : null,
    scope: row.scope ?? "",
  };
}

/** Delete a user's Google connection (disconnect). */
export async function deleteGoogleConnection(
  client: SupabaseClient,
  userId: string
): Promise<boolean> {
  const { error } = await client.from(TABLE).delete().eq("user_id", userId);
  return !error;
}

const REFRESH_SKEW_MS = 60 * 1000; // refresh 60s before expiry

/**
 * A usable access token for this user: the stored one while it is fresh,
 * otherwise a refresh (persisted back, encrypted). Returns null when the
 * user never connected, the refresh fails, or storage is unavailable.
 * Only an `invalid_grant` refresh failure (revoked/expired refresh
 * token) deletes the stored row; a transient failure (network, Google
 * 5xx) keeps the connection so the next call can retry — audit
 * 2026-12-31 lib D3.
 */
export async function getValidAccessToken(
  client: SupabaseClient,
  userId: string,
  config: GoogleOAuthConfig,
  fetchFn: typeof fetch = fetch,
  nowMs: number = Date.now()
): Promise<string | null> {
  const connection = await loadGoogleConnection(client, userId);
  if (!connection) return null;

  if (
    connection.accessToken &&
    connection.accessTokenExpiresAt !== null &&
    connection.accessTokenExpiresAt - REFRESH_SKEW_MS > nowMs
  ) {
    return connection.accessToken;
  }

  const refreshed = await refreshAccessTokenDetailed(
    config,
    connection.refreshToken,
    fetchFn,
    nowMs
  );
  if (!refreshed.ok) {
    if (refreshed.reason === "invalid_grant") {
      // Refresh token is dead (revoked / expired) — drop the stale row
      // so the UI stops claiming the user is connected.
      await deleteGoogleConnection(client, userId);
    } else {
      // Transient failure: keep the connection (and its refresh
      // token) intact for the next attempt.
      console.warn(
        "[ANVIX GOOGLE] Token refresh failed transiently; connection kept."
      );
    }
    return null;
  }

  const saved = await saveGoogleConnection(client, userId, refreshed.tokens);
  if (!saved) {
    console.warn(
      "[ANVIX GOOGLE] Refreshed token could not be saved; using it for this call only."
    );
  }
  return refreshed.tokens.accessToken;
}
