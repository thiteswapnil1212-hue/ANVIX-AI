import test from "node:test";
import assert from "node:assert/strict";
import {
  API_KEY_PREFIX,
  createApiKey,
  extractApiKey,
  generateApiKey,
  hashApiKey,
  keyDisplayPrefix,
  revokeApiKey,
} from "./api-keys.ts";

test("generateApiKey produces a unique prefixed key each time", () => {
  const a = generateApiKey();
  const b = generateApiKey();
  assert.ok(a.startsWith(API_KEY_PREFIX));
  assert.notEqual(a, b);
  assert.ok(a.length > API_KEY_PREFIX.length + 20);
});

test("hashApiKey is deterministic and never reveals the key", () => {
  const key = generateApiKey();
  const hash = hashApiKey(key);
  assert.equal(hash, hashApiKey(key));
  assert.equal(hash.length, 64);
  assert.ok(!hash.includes(key.slice(API_KEY_PREFIX.length)));
  assert.notEqual(hashApiKey(generateApiKey()), hash);
});

test("keyDisplayPrefix shows only the first 12 characters", () => {
  const key = generateApiKey();
  assert.equal(keyDisplayPrefix(key), key.slice(0, 12));
});

test("extractApiKey prefers X-API-Key, then Bearer anvix_live_ tokens", () => {
  const key = generateApiKey();
  const viaHeader = new Request("https://example.com/api/v1/chat", {
    headers: { "X-API-Key": key },
  });
  assert.equal(extractApiKey(viaHeader), key);

  const viaBearer = new Request("https://example.com/api/v1/chat", {
    headers: { Authorization: `Bearer ${key}` },
  });
  assert.equal(extractApiKey(viaBearer), key);

  // A Supabase JWT in Authorization must NOT be mistaken for an API key.
  const jwt = new Request("https://example.com/api/v1/chat", {
    headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig" },
  });
  assert.equal(extractApiKey(jwt), null);

  const none = new Request("https://example.com/api/v1/chat");
  assert.equal(extractApiKey(none), null);
});

test("createApiKey inserts only owner-writable columns (0040)", async () => {
  let inserted: Record<string, unknown> | null = null;
  const client = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserted = row;
        return {
          select: () => ({
            single: async () => ({
              data: {
                id: "k1",
                user_id: "user-1",
                key_prefix: row.key_prefix,
                name: row.name,
                scopes: ["chat"],
                rate_limit_per_min: 30,
                daily_cap: 100,
                last_used_at: null,
                created_at: "2026-12-31T00:00:00.000Z",
                revoked_at: null,
              },
              error: null,
            }),
          }),
        };
      },
    }),
  };
  const result = await createApiKey(client as never, "user-1", "Mine");
  assert.equal(result.success, true);
  assert.deepEqual(Object.keys(inserted ?? {}).sort(), [
    "key_hash",
    "key_prefix",
    "name",
    "user_id",
  ]);
});

test("revokeApiKey: RPC first, legacy only when function missing", async () => {
  const rpcClient = {
    rpc: async (name: string) => {
      assert.equal(name, "revoke_own_api_key");
      return { data: true, error: null };
    },
    from: () => {
      throw new Error("legacy must not run");
    },
  };
  assert.equal(await revokeApiKey(rpcClient as never, "user-1", "k1"), true);

  let legacyUpdates = 0;
  const legacyClient = {
    rpc: async () => ({ data: null, error: { code: "PGRST202" } }),
    from: () => ({
      update: () => {
        legacyUpdates += 1;
        const builder: Record<string, unknown> = {
          eq: () => builder,
          is: () => builder,
          select: async () => ({ data: [{ id: "k1" }], error: null }),
        };
        return builder;
      },
    }),
  };
  assert.equal(
    await revokeApiKey(legacyClient as never, "user-1", "k1"),
    true
  );
  assert.equal(legacyUpdates, 1);

  const denied = {
    rpc: async () => ({ data: null, error: { code: "42501" } }),
    from: () => {
      throw new Error("legacy must not run");
    },
  };
  assert.equal(await revokeApiKey(denied as never, "user-1", "k1"), false);
});
