import test from "node:test";
import assert from "node:assert/strict";
import { saveOwnByokKey } from "./save-key.ts";

const input = {
  userId: "user-1",
  provider: "gemini" as const,
  encryptedKey: "v2.ciphertext",
  keyHint: "1234",
};

test("saveOwnByokKey uses the RPC when it exists, no legacy write", async () => {
  let legacyWrites = 0;
  const client = {
    rpc: async (name: string) => {
      assert.equal(name, "save_own_byok_key");
      return { data: true, error: null };
    },
    from: () => {
      legacyWrites += 1;
      throw new Error("legacy must not run");
    },
  };
  assert.equal((await saveOwnByokKey(client as never, input)).ok, true);
  assert.equal(legacyWrites, 0);
});

test("saveOwnByokKey falls back only when the function is missing", async () => {
  const upserts: unknown[] = [];
  const client = {
    rpc: async () => ({ data: null, error: { code: "PGRST202" } }),
    from: () => ({
      upsert: async (row: unknown) => {
        upserts.push(row);
        return { error: null };
      },
    }),
  };
  assert.equal((await saveOwnByokKey(client as never, input)).ok, true);
  assert.equal(upserts.length, 1);

  // A real RPC error never falls back to the revoked legacy path.
  const denied = {
    rpc: async () => ({ data: null, error: { code: "42501" } }),
    from: () => {
      throw new Error("legacy must not run");
    },
  };
  assert.equal((await saveOwnByokKey(denied as never, input)).ok, false);
});
