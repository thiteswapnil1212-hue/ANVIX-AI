import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { encryptToken, parseEncryptionKey } from "./crypto.ts";
import {
  getValidAccessToken,
  loadGoogleConnection,
  saveGoogleConnection,
} from "./connections.ts";
import type { GoogleOAuthConfig } from "./oauth.ts";

// Audit 2026-12-31 lib D3: a transient Google refresh failure must
// NOT delete the stored connection; only invalid_grant may.

const CONFIG: GoogleOAuthConfig = {
  clientId: "test-client-id",
  clientSecret: "test-secret",
};

function fakeClient(row: Record<string, unknown>) {
  const calls = { deletes: 0, upserts: 0 };
  const client = {
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          return { data: row, error: null };
        },
        delete() {
          calls.deletes += 1;
          return { eq: async () => ({ error: null }) };
        },
        async upsert() {
          calls.upserts += 1;
          return { error: null };
        },
      };
    },
  };
  return { client: client as never, calls };
}

async function withEncryptionKey<T>(fn: () => Promise<T>): Promise<T> {
  const prev = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  process.env.GOOGLE_TOKEN_ENCRYPTION_KEY =
    randomBytes(32).toString("base64");
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
    else process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = prev;
  }
}

function expiredRow() {
  const key = parseEncryptionKey(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY);
  return {
    encrypted_refresh_token: encryptToken("refresh-token", key),
    encrypted_access_token: encryptToken("old-access", key),
    access_token_expires_at: new Date(Date.now() - 60_000).toISOString(),
    scope: "calendar",
  };
}

test("transient refresh failure keeps the connection row", async () => {
  await withEncryptionKey(async () => {
    const { client, calls } = fakeClient(expiredRow());
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: "backend_error" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    const token = await getValidAccessToken(client, "user-1", CONFIG, fetchFn);
    assert.equal(token, null);
    assert.equal(calls.deletes, 0);
  });
});

test("invalid_grant refresh failure deletes the dead connection row", async () => {
  await withEncryptionKey(async () => {
    const { client, calls } = fakeClient(expiredRow());
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: "invalid_grant" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    const token = await getValidAccessToken(client, "user-1", CONFIG, fetchFn);
    assert.equal(token, null);
    assert.equal(calls.deletes, 1);
  });
});

test("0040 dual-path: load/save via RPC, legacy only when missing", async () => {
  await withEncryptionKey(async () => {
    const row = expiredRow();
    let legacyReads = 0;
    const rpcClient = {
      rpc: async (name: string) => {
        if (name === "get_own_google_connection") {
          return { data: [row], error: null };
        }
        assert.equal(name, "save_own_google_connection");
        return { data: true, error: null };
      },
      from: () => {
        legacyReads += 1;
        throw new Error("legacy must not run");
      },
    };
    const loaded = await loadGoogleConnection(rpcClient as never, "user-1");
    assert.equal(loaded?.scope, "calendar");
    assert.equal(
      await saveGoogleConnection(rpcClient as never, "user-1", {
        refreshToken: "refresh-2",
        accessToken: "access-2",
        expiresAt: Date.now() + 60_000,
        scope: "calendar",
      }),
      true
    );
    assert.equal(legacyReads, 0);

    // Zero RPC rows = not connected, never a legacy retry.
    const emptyClient = {
      rpc: async () => ({ data: [], error: null }),
      from: () => {
        throw new Error("legacy must not run");
      },
    };
    assert.equal(
      await loadGoogleConnection(emptyClient as never, "user-1"),
      null
    );
  });
});
