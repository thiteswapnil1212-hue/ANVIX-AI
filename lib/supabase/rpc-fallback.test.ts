import test from "node:test";
import assert from "node:assert/strict";
import { isFunctionNotFoundError, tryRpc } from "./rpc-fallback.ts";

test("function-not-found is PGRST202 / 42883 / PostgREST message only", () => {
  assert.equal(isFunctionNotFoundError({ code: "PGRST202" }), true);
  assert.equal(isFunctionNotFoundError({ code: "42883" }), true);
  assert.equal(
    isFunctionNotFoundError({
      message: "Could not find the function public.x in the schema cache",
    }),
    true
  );
  // Real failures must never trigger the legacy fallback.
  assert.equal(isFunctionNotFoundError({ code: "42501" }), false);
  assert.equal(isFunctionNotFoundError({ code: "23505" }), false);
  assert.equal(
    isFunctionNotFoundError({ message: "permission denied for table x" }),
    false
  );
  assert.equal(isFunctionNotFoundError(null), false);
  assert.equal(isFunctionNotFoundError("PGRST202"), false);
});

test("tryRpc classifies success, missing function, and real errors", async () => {
  const ok = { rpc: async () => ({ data: true, error: null }) };
  assert.deepEqual(await tryRpc(ok as never, "f"), { ok: true, data: true });

  const missing = {
    rpc: async () => ({ data: null, error: { code: "PGRST202" } }),
  };
  const missingResult = await tryRpc(missing as never, "f");
  assert.equal(missingResult.ok, false);
  assert.equal(!missingResult.ok && missingResult.notFound, true);

  const denied = {
    rpc: async () => ({ data: null, error: { code: "42501" } }),
  };
  const deniedResult = await tryRpc(denied as never, "f");
  assert.equal(deniedResult.ok, false);
  assert.equal(!deniedResult.ok && deniedResult.notFound, false);

  // A fake client with no rpc method counts as function-not-found.
  const noRpc = await tryRpc({} as never, "f");
  assert.equal(noRpc.ok, false);
  assert.equal(!noRpc.ok && noRpc.notFound, true);
});
