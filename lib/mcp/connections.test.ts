import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptApiKey } from "../byok/crypto.ts";
import {
  deleteMcpConnection,
  getMcpConnectionState,
  listRecentMcpToolCalls,
  recordMcpToolCall,
  resolveMcpAccess,
  saveMcpPat,
  setMcpEnabled,
} from "./connections.ts";

const SECRET = "test-encryption-secret-0123456789";

// Minimal in-memory fake of the Supabase query-builder shapes
// connections.ts uses. `missingTable` simulates migration 0038 not
// being applied yet (every query errors).
function fakeClient(options: { missingTable?: boolean } = {}) {
  const rows = new Map<string, Record<string, unknown>>();
  const audit: Record<string, unknown>[] = [];
  const key = (userId: string, serverId: string) => `${userId}|${serverId}`;

  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return builder;
        },
        order: () => builder,
        limit: async () => {
          if (options.missingTable) return { data: null, error: { code: "PGRST205", message: "Could not find the table in the schema cache" } };
          return { data: [...audit].reverse(), error: null };
        },
        maybeSingle: async () => {
          if (options.missingTable) return { data: null, error: { code: "PGRST205", message: "Could not find the table in the schema cache" } };
          const row = rows.get(
            key(String(filters.user_id), String(filters.server_id))
          );
          return { data: row ?? null, error: null };
        },
        upsert: async (values: Record<string, unknown>) => {
          if (options.missingTable) return { error: { code: "PGRST205", message: "Could not find the table in the schema cache" } };
          const k = key(String(values.user_id), String(values.server_id));
          rows.set(k, { ...(rows.get(k) ?? {}), ...values });
          return { error: null };
        },
        insert: async (values: Record<string, unknown>) => {
          if (options.missingTable) return { error: { code: "PGRST205", message: "Could not find the table in the schema cache" } };
          audit.push({
            ...values,
            created_at: new Date().toISOString(),
          });
          return { error: null };
        },
        delete: () => builder,
        then: undefined,
      };
      // delete().eq().eq() is awaited directly in connections.ts —
      // make the builder thenable once delete() was called.
      let deleting = false;
      const originalDelete = builder.delete as () => unknown;
      builder.delete = () => {
        deleting = true;
        return builder;
      };
      void originalDelete;
      builder.then = (
        resolve: (value: { error: unknown }) => void
      ) => {
        if (deleting) {
          if (options.missingTable) {
            resolve({ error: { code: "PGRST205", message: "Could not find the table in the schema cache" } });
          } else {
            rows.delete(
              key(String(filters.user_id), String(filters.server_id))
            );
            resolve({ error: null });
          }
        } else {
          resolve({ error: null });
        }
      };
      void table;
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient, rows, audit };
}

test("PAT is stored encrypted (byok format) and resolves first", async () => {
  const { client, rows } = fakeClient();
  const saved = await saveMcpPat(
    client,
    "user-1",
    "github",
    "github_pat_secretvalue1234",
    SECRET
  );
  assert.deepEqual(saved, { ok: true });

  const stored = [...rows.values()][0];
  assert.notEqual(
    stored.encrypted_access_token,
    "github_pat_secretvalue1234"
  );
  assert.equal(
    decryptApiKey(String(stored.encrypted_access_token), SECRET),
    "github_pat_secretvalue1234"
  );

  // PAT wins over the OAuth cookie token at runtime.
  const access = await resolveMcpAccess(
    client,
    "user-1",
    "github",
    "oauth-cookie-token",
    SECRET
  );
  assert.equal(access.source, "pat");
  assert.equal(access.token, "github_pat_secretvalue1234");
  assert.equal(access.enabled, true);

  const state = await getMcpConnectionState(client, "user-1", "github", SECRET);
  assert.equal(state.hasPat, true);
  assert.equal(state.patLast4, "1234");
});

test("OAuth cookie token is the fallback only after explicit enable (H1)", async () => {
  const { client } = fakeClient();
  // No row = never enabled / disconnected: cookie must not resurrect.
  const beforeEnable = await resolveMcpAccess(
    client,
    "user-1",
    "github",
    "oauth-cookie-token",
    SECRET
  );
  assert.equal(beforeEnable.enabled, false);
  assert.equal(beforeEnable.token, null);
  await setMcpEnabled(client, "user-1", "github", true);
  const cookieOnly = await resolveMcpAccess(
    client,
    "user-1",
    "github",
    "oauth-cookie-token",
    SECRET
  );
  assert.equal(cookieOnly.source, "oauth-cookie");
  assert.equal(cookieOnly.enabled, true);

  const none = await resolveMcpAccess(client, "user-1", "github", null, SECRET);
  assert.equal(none.token, null);
  assert.equal(none.source, null);
});

test("enable toggle persists and survives; disconnect deletes", async () => {
  const { client } = fakeClient();
  await saveMcpPat(client, "user-1", "github", "github_pat_abc1x2345", SECRET);
  assert.deepEqual(await setMcpEnabled(client, "user-1", "github", false), {
    ok: true,
  });
  const access = await resolveMcpAccess(
    client,
    "user-1",
    "github",
    "oauth-cookie-token",
    SECRET
  );
  assert.equal(access.enabled, false);
  assert.equal(access.token, null); // off means no token handed out
  assert.equal(access.hasPat, true); // toggle did not wipe the PAT

  assert.deepEqual(
    await deleteMcpConnection(client, "user-1", "github"),
    { ok: true }
  );
  const after = await getMcpConnectionState(client, "user-1", "github", SECRET);
  assert.equal(after.enabled, false);
  assert.equal(after.hasPat, false);
  // Disconnect cannot be undone by the OAuth cookie (H1).
  const resurrected = await resolveMcpAccess(
    client,
    "user-1",
    "github",
    "oauth-cookie-token",
    SECRET
  );
  assert.equal(resurrected.token, null);
  assert.equal(resurrected.enabled, false);
});

test("missing table (0038 not applied) is tolerated honestly", async () => {
  const { client } = fakeClient({ missingTable: true });
  const state = await getMcpConnectionState(client, "user-1", "github", SECRET);
  assert.equal(state.tableAvailable, false);
  assert.equal(state.hasPat, false);

  // DB unreadable fails closed: no cookie resurrection (H1);
  // writes report not-set-up only for a missing table (M6).
  const access = await resolveMcpAccess(
    client,
    "user-1",
    "github",
    "oauth-cookie-token",
    SECRET
  );
  assert.equal(access.enabled, false);
  assert.equal(access.token, null);
  assert.equal(state.enabled, false);
  assert.deepEqual(
    await saveMcpPat(client, "user-1", "github", "github_pat_x12xx3456", SECRET),
    { ok: false, reason: "not-set-up" }
  );
  assert.deepEqual(await setMcpEnabled(client, "user-1", "github", false), {
    ok: false,
    reason: "not-set-up",
  });
});

test("no encryption secret = refuse to store, never plaintext", async () => {
  const { client, rows } = fakeClient();
  assert.deepEqual(
    await saveMcpPat(client, "user-1", "github", "github_pat_x12xx3456", null),
    { ok: false, reason: "encryption-not-configured" }
  );
  assert.equal(rows.size, 0);
});

test("audit log records outcome only and lists recent calls", async () => {
  const { client, audit } = fakeClient();
  const ok = await recordMcpToolCall(client, "user-1", {
    serverId: "github",
    toolName: "get_file_contents",
    classification: "read",
    outcome: "success",
    durationMs: 123.6,
  });
  assert.equal(ok, true);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].duration_ms, 124);
  assert.ok(!("arguments" in audit[0]));
  assert.ok(!("result" in audit[0]));

  const recent = await listRecentMcpToolCalls(client, "user-1");
  assert.equal(recent.tableAvailable, true);
  assert.equal(recent.calls[0].toolName, "get_file_contents");
  assert.equal(recent.calls[0].outcome, "success");

  const missing = fakeClient({ missingTable: true });
  assert.equal(
    await recordMcpToolCall(missing.client, "user-1", {
      serverId: "github",
      toolName: "search_code",
      classification: "read",
      outcome: "error",
      durationMs: 5,
    }),
    false
  );
  assert.deepEqual(await listRecentMcpToolCalls(missing.client, "user-1"), {
    tableAvailable: false,
    calls: [],
  });
});


test("undecryptable PAT surfaces instead of falling through to cookie (M6)", async () => {
  const { client, rows } = fakeClient();
  await saveMcpPat(client, "user-1", "github", "github_pat_testtoken1234", SECRET);
  const row = [...rows.values()][0];
  row.encrypted_access_token = "not-a-valid-envelope";
  const access = await resolveMcpAccess(
    client,
    "user-1",
    "github",
    "oauth-cookie-token",
    SECRET
  );
  assert.equal(access.patUnreadable, true);
  assert.equal(access.token, null);
  const state = await getMcpConnectionState(client, "user-1", "github", SECRET);
  assert.equal(state.patUnreadable, true);
  assert.equal(state.hasPat, false);
});

test("saveMcpPat rejects non-PAT strings (M6)", async () => {
  const { client, rows } = fakeClient();
  assert.deepEqual(
    await saveMcpPat(client, "user-1", "github", "hunter2", SECRET),
    { ok: false, reason: "failed" }
  );
  assert.equal(rows.size, 0);
});

test("0040 dual-path: PAT save/load/record via RPC when present", async () => {
  const rpcCalls: string[] = [];
  let storedEncrypted = "";
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push(name);
      if (name === "save_own_mcp_pat") {
        storedEncrypted = String(args.p_encrypted_access_token);
        return { data: true, error: null };
      }
      if (name === "get_own_mcp_connection") {
        return {
          data: [
            {
              server_id: "github",
              server_url: "https://api.githubcopilot.com/mcp/",
              encrypted_access_token: storedEncrypted,
              enabled: true,
              updated_at: null,
            },
          ],
          error: null,
        };
      }
      assert.equal(name, "record_mcp_tool_call");
      return { data: true, error: null };
    },
    from: () => {
      throw new Error("legacy must not run");
    },
  };
  const saved = await saveMcpPat(
    client as never,
    "user-1",
    "github",
    "github_pat_1234567890abcdef1234",
    SECRET
  );
  assert.deepEqual(saved, { ok: true });
  const access = await resolveMcpAccess(
    client as never,
    "user-1",
    "github",
    null,
    SECRET
  );
  assert.equal(access.source, "pat");
  assert.equal(
    await recordMcpToolCall(client as never, "user-1", {
      serverId: "github",
      toolName: "search",
      classification: "read",
      outcome: "success",
      durationMs: 12,
    }),
    true
  );
  assert.deepEqual(rpcCalls, [
    "save_own_mcp_pat",
    "get_own_mcp_connection",
    "record_mcp_tool_call",
  ]);
});
