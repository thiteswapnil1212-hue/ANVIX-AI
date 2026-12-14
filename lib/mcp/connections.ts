import type { SupabaseClient } from "@supabase/supabase-js";
import {
  decryptApiKey,
  encryptApiKey,
  getByokEncryptionSecret,
  keyLast4,
} from "../byok/crypto.ts";
import { getMcpServer, type McpServerId } from "./registry.ts";

/**
 * MCP connection storage (Supabase `mcp_connections`, migration 0038)
 * + the tool-call audit log (`mcp_tool_calls`).
 *
 * Shape follows `google_connections` (lib/google/connections.ts):
 * tokens AES-256-GCM encrypted before they reach the table, decrypted
 * only inside server routes, an undecryptable row counts as "no
 * stored token", and a missing table (migration 0038 not applied
 * yet) is tolerated honestly — callers get `tableAvailable: false`
 * and say "not set up yet" instead of faking success or 500ing.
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
  /** Last 4 of the stored PAT for display — never the token. */
  patLast4: string | null;
}

export interface ResolvedMcpAccess {
  serverId: McpServerId;
  tableAvailable: boolean;
  enabled: boolean;
  hasPat: boolean;
  /** Bearer token to use, or null when nothing is connected. */
  token: string | null;
  source: "pat" | "oauth-cookie" | null;
}

async function loadRow(
  client: SupabaseClient,
  userId: string,
  serverId: McpServerId
): Promise<{ row: ConnectionRow | null; tableAvailable: boolean }> {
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
    // Default ON after connect (plan §3.3): no row yet means the
    // user connected via OAuth and never toggled — enabled.
    enabled: row ? row.enabled : true,
    hasPat: pat !== null,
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
  const enabled = row ? row.enabled : true;
  if (pat) {
    return {
      serverId,
      tableAvailable,
      enabled,
      hasPat: true,
      token: pat,
      source: "pat",
    };
  }
  if (cookieToken) {
    return {
      serverId,
      tableAvailable,
      enabled,
      hasPat: false,
      token: cookieToken,
      source: "oauth-cookie",
    };
  }
  return {
    serverId,
    tableAvailable,
    enabled,
    hasPat: false,
    token: null,
    source: null,
  };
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
  if (!server || !pat.trim()) return { ok: false, reason: "failed" };
  if (!secret) return { ok: false, reason: "encryption-not-configured" };

  let encrypted: string;
  try {
    encrypted = encryptApiKey(pat.trim(), secret);
  } catch {
    return { ok: false, reason: "encryption-not-configured" };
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
    return error ? { ok: false, reason: "not-set-up" } : { ok: true };
  } catch {
    return { ok: false, reason: "not-set-up" };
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
    return error ? { ok: false, reason: "not-set-up" } : { ok: true };
  } catch {
    return { ok: false, reason: "not-set-up" };
  }
}

/** Disconnect: delete the row (stored PAT and toggle state). */
export async function deleteMcpConnection(
  client: SupabaseClient,
  userId: string,
  serverId: McpServerId
): Promise<McpWriteResult> {
  try {
    const { error } = await client
      .from(CONNECTIONS_TABLE)
      .delete()
      .eq("user_id", userId)
      .eq("server_id", serverId);
    return error ? { ok: false, reason: "not-set-up" } : { ok: true };
  } catch {
    return { ok: false, reason: "not-set-up" };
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
