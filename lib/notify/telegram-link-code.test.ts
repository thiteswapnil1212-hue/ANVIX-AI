import test from "node:test";
import assert from "node:assert/strict";
import { mintTelegramLinkCode } from "./telegram-link-code.ts";

const input = {
  userId: "user-1",
  code: "ABCD1234",
  expiresAt: "2026-12-31T00:10:00.000Z",
};

test("mint uses the RPC expiry when the function exists", async () => {
  const client = {
    rpc: async (name: string) => {
      assert.equal(name, "mint_telegram_link_code");
      return { data: "2026-12-31T00:11:00.000Z", error: null };
    },
    from: () => {
      throw new Error("legacy must not run");
    },
  };
  assert.deepEqual(await mintTelegramLinkCode(client as never, input), {
    ok: true,
    expiresAt: "2026-12-31T00:11:00.000Z",
  });
});

test("mint falls back pre-0040 and preserves 23505 for the retry loop", async () => {
  const legacy = {
    rpc: async () => ({ data: null, error: { code: "PGRST202" } }),
    from: () => ({
      insert: async () => ({ error: null }),
    }),
  };
  assert.deepEqual(await mintTelegramLinkCode(legacy as never, input), {
    ok: true,
    expiresAt: input.expiresAt,
  });

  const collision = {
    rpc: async () => ({ data: null, error: { code: "23505" } }),
    from: () => {
      throw new Error("legacy must not run");
    },
  };
  const result = await mintTelegramLinkCode(collision as never, input);
  assert.equal(result.ok, false);
  assert.equal(
    !result.ok && (result.error as { code?: string }).code,
    "23505"
  );
});
