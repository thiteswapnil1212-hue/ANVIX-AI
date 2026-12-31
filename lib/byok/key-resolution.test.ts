import test from "node:test";
import assert from "node:assert/strict";

import { encryptApiKey } from "./crypto.ts";
import {
  fetchStoredByokKey,
  getStoredKeyStatus,
  isValidGeminiKeyFormat,
  resolveApiKeySource,
  resolveCallerApiKey,
  verifyGeminiKey,
} from "./key-resolution.ts";

const SECRET = "test-secret-that-is-long-enough-0123456789";
const OWN_KEY = "AIzaSyOwnKeyForUnitTestsOnly1234567890ab";
const SHARED_KEY = "AIzaSySharedServerKeyForTests0123456789";
const ENCRYPTED_OWN = encryptApiKey(OWN_KEY, SECRET);

function requestWithAuth(token?: string): Request {
  return new Request("http://localhost/api/chat", {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

test("resolveApiKeySource prefers the stored key when asked for it", () => {
  assert.deepEqual(
    resolveApiKeySource({
      useOwnKey: true,
      encryptedKey: ENCRYPTED_OWN,
      sharedKey: SHARED_KEY,
      secret: SECRET,
    }),
    { key: OWN_KEY, source: "byok", userId: null }
  );
});

test("resolveApiKeySource logs the fallback when a stored key fails to decrypt (P2-20)", () => {
  // The fallback itself is deliberate (rotated secret must not break
  // chat), but it used to be silent — a stored key that never
  // decrypts was indistinguishable from "no key stored". The log
  // carries no key material and no user id.
  const warnings: unknown[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.join(" "));
  };
  try {
    // Undecryptable stored key (secret rotated): shared + one warn.
    const fallback = resolveApiKeySource({
      useOwnKey: true,
      encryptedKey: ENCRYPTED_OWN,
      sharedKey: SHARED_KEY,
      secret: "a-different-long-enough-secret-1",
    });
    assert.equal(fallback.source, "shared");
    assert.equal(warnings.length, 1);
    assert.match(
      String(warnings[0]),
      /Stored own key could not be decrypted/
    );
    assert.ok(
      !String(warnings[0]).includes(OWN_KEY),
      "the fallback log must never carry key material"
    );

    // No stored key but own-key requested: shared + honest warn.
    warnings.length = 0;
    assert.equal(
      resolveApiKeySource({
        useOwnKey: true,
        encryptedKey: null,
        sharedKey: SHARED_KEY,
        secret: SECRET,
      }).source,
      "shared"
    );
    assert.equal(warnings.length, 1);
    warnings.length = 0;

    // BYOK decrypts fine: no warn.
    assert.equal(
      resolveApiKeySource({
        useOwnKey: true,
        encryptedKey: ENCRYPTED_OWN,
        sharedKey: SHARED_KEY,
        secret: SECRET,
      }).source,
      "byok"
    );
    assert.equal(warnings.length, 0);
  } finally {
    console.warn = originalWarn;
  }
});

test("resolveApiKeySource falls back to shared when not asked, absent, or undecryptable", () => {
  const base = {
    encryptedKey: ENCRYPTED_OWN,
    sharedKey: SHARED_KEY,
    secret: SECRET,
  };
  // Flag off: stored key is ignored.
  assert.equal(
    resolveApiKeySource({ ...base, useOwnKey: false }).source,
    "shared"
  );
  // No stored key.
  assert.equal(
    resolveApiKeySource({ ...base, useOwnKey: true, encryptedKey: null })
      .source,
    "shared"
  );
  // Stored key undecryptable (secret rotated): shared, not an error.
  assert.deepEqual(
    resolveApiKeySource({
      ...base,
      useOwnKey: true,
      secret: "a-different-long-enough-secret-1",
    }),
    { key: SHARED_KEY, source: "shared", userId: null }
  );
  // BYOK configured but no encryption secret at all: shared.
  assert.equal(
    resolveApiKeySource({ ...base, useOwnKey: true, secret: null }).source,
    "shared"
  );
});

test("getStoredKeyStatus: ok / undecryptable / absent / unknown (A-P2-12)", () => {
  // A stored key that decrypts under this deploy's secret.
  assert.equal(getStoredKeyStatus(ENCRYPTED_OWN, SECRET), "ok");
  // Same blob, rotated secret: the key is there but unusable — the
  // case Settings used to show as a healthy stored key.
  assert.equal(
    getStoredKeyStatus(ENCRYPTED_OWN, "a-different-secret-0123456789"),
    "undecryptable"
  );
  // Tampered blob: undecryptable, never an error.
  const tampered = `${ENCRYPTED_OWN.slice(0, -4)}AAAA`;
  assert.equal(getStoredKeyStatus(tampered, SECRET), "undecryptable");
  // No stored key row.
  assert.equal(getStoredKeyStatus(null, SECRET), "absent");
  // A stored key but no usable secret on this deploy: decryptability
  // cannot be tested, so it is unknown, not undecryptable.
  assert.equal(getStoredKeyStatus(ENCRYPTED_OWN, null), "unknown");
  assert.equal(getStoredKeyStatus(ENCRYPTED_OWN, ""), "unknown");
});

test("resolveApiKeySource reports none when neither key exists", () => {
  assert.deepEqual(
    resolveApiKeySource({
      useOwnKey: false,
      encryptedKey: null,
      sharedKey: undefined,
      secret: SECRET,
    }),
    { key: null, source: "none", userId: null }
  );
});

test("resolveCallerApiKey uses the caller's key only for a verified user who asked", async () => {
  const resolved = await resolveCallerApiKey(requestWithAuth("tok-1"), {
    useOwnKey: true,
    sharedKey: SHARED_KEY,
    secret: SECRET,
    verifyToken: async (token) => (token === "tok-1" ? "user-1" : null),
    fetchStoredKey: async (userId) =>
      userId === "user-1"
        ? { encryptedKey: ENCRYPTED_OWN, keyLast4: "90ab", verifiedAt: null }
        : null,
  });
  assert.deepEqual(resolved, {
    key: OWN_KEY,
    source: "byok",
    userId: "user-1",
  });
});

test("resolveCallerApiKey reuses a pre-verified user id without verifying again", async () => {
  let verifyCalls = 0;
  const countingVerify = async () => {
    verifyCalls += 1;
    return "user-1";
  };

  // Pre-verified user: the verifier is never called, the stored key
  // is still fetched for that user id, and the user id flows through.
  const resolved = await resolveCallerApiKey(requestWithAuth("tok-1"), {
    useOwnKey: true,
    sharedKey: SHARED_KEY,
    secret: SECRET,
    verifiedUserId: "user-1",
    verifyToken: countingVerify,
    fetchStoredKey: async (userId) =>
      userId === "user-1"
        ? { encryptedKey: ENCRYPTED_OWN, keyLast4: "90ab", verifiedAt: null }
        : null,
  });
  assert.deepEqual(resolved, {
    key: OWN_KEY,
    source: "byok",
    userId: "user-1",
  });
  assert.equal(verifyCalls, 0);

  // Pre-verified unverified caller (null): no verify, no stored-key
  // fetch, shared.
  let fetchCalls = 0;
  const unverified = await resolveCallerApiKey(requestWithAuth("tok-9"), {
    useOwnKey: true,
    sharedKey: SHARED_KEY,
    secret: SECRET,
    verifiedUserId: null,
    verifyToken: countingVerify,
    fetchStoredKey: async () => {
      fetchCalls += 1;
      return null;
    },
  });
  assert.deepEqual(unverified, {
    key: SHARED_KEY,
    source: "shared",
    userId: null,
  });
  assert.equal(verifyCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("resolveCallerApiKey falls back to shared for unverified callers and for users without a key", async () => {
  const deps = {
    sharedKey: SHARED_KEY,
    secret: SECRET,
    verifyToken: async () => null,
    fetchStoredKey: async () => null,
  };

  // Unverified caller (no token at all): shared, no fetch attempted.
  const unverified = await resolveCallerApiKey(requestWithAuth(), {
    ...deps,
    useOwnKey: true,
  });
  assert.deepEqual(unverified, {
    key: SHARED_KEY,
    source: "shared",
    userId: null,
  });

  // Signed-in user with no stored key: shared.
  const noKey = await resolveCallerApiKey(requestWithAuth("tok-2"), {
    ...deps,
    useOwnKey: true,
    verifyToken: async () => "user-2",
  });
  assert.deepEqual(noKey, {
    key: SHARED_KEY,
    source: "shared",
    userId: "user-2",
  });
});

test("fetchStoredByokKey returns null when the table/client is missing or errors", async () => {
  // No client (Supabase unconfigured).
  assert.equal(await fetchStoredByokKey("u1", "tok", () => null), null);

  // RPC throws (e.g. migration 0030 not run yet): null, not a throw.
  const throwingClient = {
    rpc: () => {
      throw new Error("function does not exist");
    },
  };
  assert.equal(
    await fetchStoredByokKey(
      "u1",
      "tok",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => throwingClient as any
    ),
    null
  );

  // RPC returns an error row: null. The stub exposes `.rpc` +
  // `.maybeSingle` like the real client so a shape mismatch
  // surfaces here, not live.
  const errorClient = {
    rpc: () => ({
      maybeSingle: async () => ({
        data: null,
        error: { code: "42883", message: "function does not exist" },
      }),
    }),
  };
  assert.equal(
    await fetchStoredByokKey(
      "u1",
      "tok",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => errorClient as any
    ),
    null
  );
});

/** RPC stub that records the function name + params. */
function mockRpcClient(row: Record<string, unknown> | null) {
  const calls: { fn: string; params: Record<string, unknown> } = {
    fn: "",
    params: {},
  };
  return {
    calls,
    client: {
      rpc: (fn: string, params: Record<string, unknown>) => {
        calls.fn = fn;
        calls.params = params;
        return {
          maybeSingle: async () => ({ data: row, error: null }),
        };
      },
    },
  };
}

test("fetchStoredByokKey reads the stored key through get_own_byok_key (B-P1-2)", async () => {
  const { calls, client } = mockRpcClient({
    encrypted_key: ENCRYPTED_OWN,
    key_hint: "90ab",
    is_valid: true,
    last_validated_at: "2026-11-22T00:00:00Z",
  });
  assert.deepEqual(
    await fetchStoredByokKey(
      "u1",
      "tok",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => client as any
    ),
    {
      encryptedKey: ENCRYPTED_OWN,
      keyLast4: "90ab",
      verifiedAt: "2026-11-22T00:00:00Z",
    }
  );
  // Pins the read to migration 0030: the RPC — not a direct select
  // of encrypted_key, which the 0005 column revoke blocks (42501)
  // — and the caller's own id + the gemini provider.
  assert.equal(calls.fn, "get_own_byok_key");
  assert.deepEqual(calls.params, { p_user_id: "u1", p_provider: "gemini" });
});

test("fetchStoredByokKey treats an invalid row as absent (B-P1-2)", async () => {
  // The old direct select filtered is_valid in the query; the RPC
  // returns the row and the mapping filters it instead.
  const { client } = mockRpcClient({
    encrypted_key: ENCRYPTED_OWN,
    key_hint: "90ab",
    is_valid: false,
    last_validated_at: "2026-11-22T00:00:00Z",
  });
  assert.equal(
    await fetchStoredByokKey(
      "u1",
      "tok",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => client as any
    ),
    null
  );
});

test("fetchStoredByokKey maps a missing hint/verification to empty values", async () => {
  const { client } = mockRpcClient({
    encrypted_key: ENCRYPTED_OWN,
    key_hint: null,
    is_valid: true,
    last_validated_at: null,
  });
  assert.deepEqual(
    await fetchStoredByokKey(
      "u1",
      "tok",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => client as any
    ),
    { encryptedKey: ENCRYPTED_OWN, keyLast4: "", verifiedAt: null }
  );
});

test("isValidGeminiKeyFormat accepts AIza keys and rejects the rest", () => {
  assert.equal(isValidGeminiKeyFormat(OWN_KEY), true);
  assert.equal(isValidGeminiKeyFormat("AIzaShort"), false);
  assert.equal(isValidGeminiKeyFormat("sk-not-a-gemini-key-1234567890"), false);
  assert.equal(isValidGeminiKeyFormat(""), false);
});

test("verifyGeminiKey accepts a 200, rejects a 400, and survives a network failure", async () => {
  const okFetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;
  assert.deepEqual(await verifyGeminiKey(OWN_KEY, okFetch), { valid: true });

  const badFetch = (async () =>
    new Response("{}", { status: 400 })) as typeof fetch;
  const bad = await verifyGeminiKey(OWN_KEY, badFetch);
  assert.equal(bad.valid, false);
  assert.match(bad.error ?? "", /rejected this key/);

  const downFetch = (async () => {
    throw new Error("network down");
  }) as typeof fetch;
  const down = await verifyGeminiKey(OWN_KEY, downFetch);
  assert.equal(down.valid, false);
  assert.match(down.error ?? "", /Could not reach Google/);

  // Bad format never hits the network.
  let called = false;
  const countingFetch = (async () => {
    called = true;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  assert.equal((await verifyGeminiKey("nope", countingFetch)).valid, false);
  assert.equal(called, false);
});
