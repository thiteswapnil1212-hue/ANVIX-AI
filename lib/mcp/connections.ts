import type { SupabaseClient } from "@supabase/supabase-js";
import {
  decryptApiKey,
  encryptApiKey,
  getByokEncryptionSecret,
  keyLast4,
} from "../byok/crypto.ts";
import { getMcpServer, type McpServerId } from "./registry.ts";
import { tryRpc } from "../supabase/rpc-fallback.ts";

/**
 * MCP connection storage (Supabase `mcp_connections`, migration 0038)
 * + the tool-call audit log (`mcp_tool_calls`).
 *
 * Shape follows `google_connections` (lib/google/connections.ts):
 * tokens AES-256-GCM encrypted before they reach the table, decrypted
 * only inside server routes, an undecryptable row is reported
 * (`patUnreadable`) and never silently replaced by the OAuth
 * cookie, and a missing table / DB read error FAILS CLOSED
 * (audit H1): no row, a deleted row, or an unreadable row all
 * mean tools are OFF and no token is handed out — disconnect and
 * the off toggle can never be undone by the cookie fallback.
 * Callers get `tableAvailable: false` and say "not set up yet"
 * instead of faking success or 500ing.
 *
 * ENCRYPTION FORMAT: lib/byok/crypto.ts ONLY (the `user_api_keys`
 * envelope). NEVER lib/crypto/user-keys.ts — it is a different,
 * incompatible envelope that happens to share the
 * BYOK_ENCRYPTION_KEY env var (G-08); a token encrypted with one
 * format cannot be decrypted with the other, so mixing them would
 * silently strand stored PATs.
 *
 * GitHub Phase 1 auth, both paths (runtime order: PAT first):
 * 1. A user-pasted fine-grained PAT, stored encrypted here.
 * 2. The existing GitHub OAuth token, read server-side from its
 *    cookie by the route and passed in — never copied into this
 *    table. Whether GitHub accepts that OAuth token as a Bearer on
 *    the hosted MCP endpoint is unverified until the live check;
 *    the PAT path works regardless, and if both fail the UI shows
 *    "Reconnect needed", never a fake connected state.
 */

const CONNECTIONS_TABLE = "mcp_connections";
const AUDIT_TABLE = "mcp_tool_calls";

interface ConnectionRow {
  server_id: string;
  server_url: string;
  encrypted_access_token: string | null;
  enabled: boolean;
  updated_at: string | null;
}

export interface McpConnectionState {
  serverId: McpServerId;
  /** False until migration 0038 is applied live. */
  tableAvailable: boolean;
  /** A row exists (PAT stored and/or enable state recorded). */
  hasRow: boolean;
  enabled: boolean;
  hasPat: boolean;
  /** A PAT row exists but cannot be decrypted (broken/rotated key). */
  patUnreadable: boolean;
  /** Last 4 of the stored PAT for display — never the token. */
  patLast4: string | null;
}

export interface ResolvedMcpAccess {
  serverId: McpServerId;
  tableAvailable: boolean;
  enabled: boolean;
  hasPat: boolean;
  patUnreadable: boolean;
  /** Bearer token to use, or null when nothing is connected,
   *  tools are disabled, or state could not be read (fail closed). */
  token: string | null;
  source: "pat" | "oauth-cookie" | null;
}

async function loadRow(
  client: SupabaseClient,
  userId: string,
  serverId: McpServerId
): Promise<{ row: ConnectionRow | null; tableAvailable: boolean }> {
  // Migration 0040 dual-path: get_own_mcp_connection RPC first
  // (ciphertext SELECT revoked there), legacy select only while
  // the function does not exist. Zero RPC rows = no connection.
  const rpc = await tryRpc(client, "get_own_mcp_connection", {
    p_server_id: serverId,
  });
  if (rpc.ok) {
    const rows = Array.isArray(rpc.data) ? rpc.data : [];
    return {
      row: (rows[0] as ConnectionRow | undefined) ?? null,
      tableAvailable: true,
    };
  }
  if (!rpc.notFound) return { row: null, tableAvailable: false };
  try {
    const { data, error } = await client
      .from(CONNECTIONS_TABLE)
      .select(
        "server_id, server_url, encrypted_access_token, enabled, updated_at"
      )
      .eq("user_id", userId)
      .eq("server_id", serverId)
      .maybeSingle();
    if (error) return { row: null, tableAvailable: false };
    return { row: (data as ConnectionRow | null) ?? null, tableAvailable: true };
  } catch {
    return { row: null, tableAvailable: false };
  }
}

function decryptPat(
  row: ConnectionRow | null,
  secret: string | null
): string | null {
  if (!row?.encrypted_access_token || !secret) return null;
  return decryptApiKey(row.encrypted_access_token, secret);
}

/** Connection state for Settings — status only, never the token. */
export async function getMcpConnectionState(
  client: SupabaseClient,
  userId: string,
  serverId: McpServerId,
  secret: string | null = getByokEncryptionSecret()
): Promise<McpConnectionState> {
  const { row, tableAvailable } = await loadRow(client, userId, serverId);
  const pat = decryptPat(row, secret);
  return {
    serverId,
    tableAvailable,
    hasRow: row !== null,
    // Fail closed (H1): no row (never enabled, or disconnected) or
    // an unreadable table means OFF — never default-on.
    enabled: tableAvailable && row !== null ? row.enabled : false,
    hasPat: pat !== null,
    patUnreadable: Boolean(row?.encrypted_access_token) && pat === null,
    patLast4: pat ? keyLast4(pat) : null,
  };
}

/**
 * The token a chat request should use for this server: stored PAT if
 * present and decryptable, else the OAuth cookie token the route
 * read. `enabled: false` means the user toggled tools off — callers
 * must not offer the catalogue at all.
 */
export async function resolveMcpAccess(
  client: SupabaseClient,
  userId: string,
  serverId: McpServerId,
  cookieToken: string | null,
  secret: string | null = getByokEncryptionSecret()
): Promise<ResolvedMcpAccess> {
  const { row, tableAvailable } = await loadRow(client, userId, serverId);
  const pat = decryptPat(row, secret);
  const patUnreadable =
    Boolean(row?.encrypted_access_token) && pat === null;
  // Fail closed (H1): unreadable state, no row (never enabled or
  // disconnected), or toggled off => no token at all. The OAuth
  // cookie only counts when a row explicitly enables tools.
  const enabled = tableAvailable && row !== null ? row.enabled : false;
  if (!enabled) {
    return {
      serverId,
      tableAvailable,
      enabled: false,
      hasPat: pat !== null,
      patUnreadable,
      token: null,
      source: null,
    };
  }
  if (pat) {
    return {
      serverId,
      tableAvailable,
      enabled,
      hasPat: true,
      patUnreadable: false,
      token: pat,
      source: "pat",
    };
  }
  if (patUnreadable) {
    // A stored PAT that no longer decrypts must surface, not
    // silently fall through to a different credential (M6).
    return {
      serverId,
      tableAvailable,
      enabled,
      hasPat: false,
      patUnreadable: true,
      token: null,
      source: null,
    };
  }
  if (cookieToken) {
    return {
      serverId,
      tableAvailable,
      enabled,
      hasPat: false,
      patUnreadable: false,
      token: cookieToken,
      source: "oauth-cookie",
    };
  }
  return {
    serverId,
    tableAvailable,
    enabled,
    hasPat: false,
    patUnreadable: false,
    token: null,
    source: null,
  };
}

/**
 * Only a genuinely missing table is "not-set-up" (M6): RLS,
 * permission and constraint failures are "failed", so the user is
 * not told a migration is pending when something else broke.
 */
function writeFailureReason(error: unknown): "not-set-up" | "failed" {
  const record =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : {};
  const code = typeof record.code === "string" ? record.code : "";
  const message =
    typeof record.message === "string" ? record.message.toLowerCase() : "";
  if (
    code === "PGRST205" ||
    code === "42P01" ||
    message.includes("does not exist") ||
    message.includes("schema cache") ||
    message.includes("could not find the table")
  ) {
    return "not-set-up";
  }
  return "failed";
}

export type McpWriteResult =
  | { ok: true }
  | { ok: false; reason: "not-set-up" | "encryption-not-configured" | "failed" };

/** Store a user-pasted PAT, encrypted. Never stores plaintext. */
export async function saveMcpPat(
  client: SupabaseClient,
  userId: string,
  serverId: McpServerId,
  pat: string,
  secret: string | null = getByokEncryptionSecret()
): Promise<McpWriteResult> {
  const server = getMcpServer(serverId);
  const trimmedPat = pat.trim();
  if (
    !server ||
    trimmedPat.length < 20 ||
    !(trimmedPat.startsWith("github_pat_") || trimmedPat.startsWith("ghp_"))
  ) {
    return { ok: false, reason: "failed" };
  }
  if (!secret) return { ok: false, reason: "encryption-not-configured" };

  let encrypted: string;
  try {
    encrypted = encryptApiKey(trimmedPat, secret);
  } catch {
    return { ok: false, reason: "encryption-not-configured" };
  }

  // Migration 0040 dual-path: save_own_mcp_pat RPC first, legacy
  // upsert only while the function does not exist.
  const rpc = await tryRpc(client, "save_own_mcp_pat", {
    p_server_id: serverId,
    p_server_url: server.url,
    p_encrypted_access_token: encrypted,
  });
  if (rpc.ok) {
    return rpc.data === true ? { ok: true } : { ok: false, reason: "failed" };
  }
  if (!rpc.notFound) {
    return { ok: false, reason: writeFailureReason(rpc.error) };
  }
  try {
    const { error } = await client.from(CONNECTIONS_TABLE).upsert(
      {
        user_id: userId,
        server_id: serverId,
        server_url: server.url,
        encrypted_access_token: encrypted,
        enabled: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,server_id" }
    );
    return error ? { ok: false, reason: writeFailureReason(error) } : { ok: true };
  } catch (error) {
    return { ok: false, reason: writeFailureReason(error) };
  }
}

/**
 * Record the enable/disable toggle. Creates the row (no token
 * columns) when an OAuth-only user toggles before ever pasting a PAT.
 */
export async function setMcpEnabled(
  client: SupabaseClient,
  userId: string,
  serverId: McpServerId,
  enabled: boolean
): Promise<McpWriteResult> {
  const server = getMcpServer(serverId);
  if (!server) return { ok: false, reason: "failed" };
  try {
    const { error } = await client.from(CONNECTIONS_TABLE).upsert(
      {
        user_id: userId,
        server_id: serverId,
        server_url: server.url,
        enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,server_id" }
    );
    return error
      ? { ok: false, reason: writeFailureReason(error) }
      : { ok: true };
  } catch (error) {
    return { ok: false, reason: writeFailureReason(error) };
  }
}

/**
 * Disconnect: clear the stored PAT and record tools OFF in a
 * tombstone row, so a later OAuth cookie can never resurrect the
 * connection (H1). (Resolve also fails closed with no row, so a
 * pre-tombstone deleted row stays disconnected too.)
 */
export async function deleteMcpConnection(
  client: SupabaseClient,
  userId: string,
  serverId: McpServerId
): Promise<McpWriteResult> {
  const server = getMcpServer(serverId);
  if (!server) return { ok: false, reason: "failed" };
  try {
    const { error } = await client.from(CONNECTIONS_TABLE).upsert(
      {
        user_id: userId,
        server_id: serverId,
        server_url: server.url,
        encrypted_access_token: null,
        enabled: false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,server_id" }
    );
    if (!error) return { ok: true };
    // Migration 0040 revokes writes to the token column: the
    // tombstone then records tools OFF without clearing the stored
    // ciphertext (resolveMcpAccess fails closed on enabled:false,
    // so the retained PAT is never handed out).
    if ((error as { code?: string }).code === "42501") {
      const { error: retryError } = await client
        .from(CONNECTIONS_TABLE)
        .upsert(
          {
            user_id: userId,
            server_id: serverId,
            server_url: server.url,
            enabled: false,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id,server_id" }
        );
      return retryError
        ? { ok: false, reason: writeFailureReason(retryError) }
        : { ok: true };
    }
    return { ok: false, reason: writeFailureReason(error) };
  } catch (error) {
    return { ok: false, reason: writeFailureReason(error) };
  }
}

// --- Audit log -------------------------------------------------------------
// Tool name + outcome + duration ONLY. Arguments and results are
// never stored (plan §3.5). Best-effort: a missing table or a failed
// insert never fails the chat answer.

export interface McpToolCallAudit {
  serverId: McpServerId;
  toolName: string;
  classification: "read" | "write";
  outcome: "success" | "error";
  durationMs: number;
}

export async function recordMcpToolCall(
  client: SupabaseClient,
  userId: string,
  audit: McpToolCallAudit
): Promise<boolean> {
  // Migration 0040 dual-path: record_mcp_tool_call RPC first
  // (direct inserts revoked there), legacy insert only while the
  // function does not exist.
  const rpc = await tryRpc(client, "record_mcp_tool_call", {
    p_server_id: audit.serverId,
    p_tool_name: audit.toolName,
    p_classification: audit.classification,
    p_outcome: audit.outcome,
    p_duration_ms: Math.max(0, Math.round(audit.durationMs)),
  });
  if (rpc.ok) return rpc.data === true;
  if (!rpc.notFound) return false;
  try {
    const { error } = await client.from(AUDIT_TABLE).insert({
      user_id: userId,
      server_id: audit.serverId,
      tool_name: audit.toolName,
      classification: audit.classification,
      approved_by: "auto",
      outcome: audit.outcome,
      duration_ms: Math.max(0, Math.round(audit.durationMs)),
    });
    return !error;
  } catch {
    return false;
  }
}

export interface McpToolCallRecord {
  serverId: string;
  toolName: string;
  outcome: string;
  durationMs: number;
  createdAt: string;
}

export async function listRecentMcpToolCalls(
  client: SupabaseClient,
  userId: string,
  limit = 10
): Promise<{ tableAvailable: boolean; calls: McpToolCallRecord[] }> {
  try {
    const { data, error } = await client
      .from(AUDIT_TABLE)
      .select("server_id, tool_name, outcome, duration_ms, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) {
      return { tableAvailable: false, calls: [] };
    }
    return {
      tableAvailable: true,
      calls: data.map((row) => {
        const record = row as Record<string, unknown>;
        return {
          serverId: String(record.server_id ?? ""),
          toolName: String(record.tool_name ?? ""),
          outcome: String(record.outcome ?? ""),
          durationMs: Number(record.duration_ms ?? 0),
          createdAt: String(record.created_at ?? ""),
        };
      }),
    };
  } catch {
    return { tableAvailable: false, calls: [] };
  }
}
