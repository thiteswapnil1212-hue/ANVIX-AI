import test from "node:test";
import assert from "node:assert/strict";

import {
  PERSONALISATION_INFERRED_KEY,
  cacheInferredLabels,
  clearCachedInferredLabels,
  clearPersonalisationData,
  readCachedInferredLabels,
  readCachedInferredUpdatedAt,
  resetPersonalisationProfileSession,
  sendPersonalisationCountsKeepalive,
  setPersonalisationUserId,
  shouldTriggerInference,
  syncPersonalisationCounts,
  triggerPersonalisationInference,
} from "./personalisation-profile.ts";
import { emptySignalStore, readSeedAttribution } from "./personalisation-signals.ts";

// The suite has no jsdom: localStorage is absent here, so the cache
// tests pin the in-memory path (the storage path is the same code
// behind a `typeof window` guard) and the trigger tests stub the
// global fetch (the generate.test.ts pattern). The per-user tests
// install the same in-memory localStorage stub the signals tests
// use, so the two-account round-trip pins the stored bytes too.

const TEST_USER = "user-1";

/** The per-user storage key a bound test user reads/writes. */
function userKey(userId: string = TEST_USER): string {
  return `${PERSONALISATION_INFERRED_KEY}:${userId}`;
}

/** Install an in-memory localStorage stub; returns the uninstaller. */
function installStorageStub() {
  const data = new Map<string, string>();
  const stub = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    // A1 item 8: the unbound-clear sweep enumerates via length/key
    // (the storage API) — the stub must offer both, like a browser.
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
  };
  const holder = globalThis as unknown as { window?: unknown };
  const prev = holder.window;
  holder.window = { localStorage: stub };
  return {
    get: (key: string) => data.get(key) ?? null,
    set: (key: string, value: string) => {
      data.set(key, value);
    },
    raw: (key: string = userKey()) => data.get(key) ?? null,
    uninstall: () => {
      if (prev === undefined) delete holder.window;
      else holder.window = prev;
    },
  };
}

/**
 * Reset the session guards AND bind the cache to a test user.
 * Binding is required — unbound reads are [] and unbound writes
 * no-op by design, so every cache test goes through here.
 */
function resetForUser(userId: string = TEST_USER): void {
  resetPersonalisationProfileSession();
  setPersonalisationUserId(userId);
}

type FetchStub = (
  url: string,
  init?: Record<string, unknown>
) => Promise<Response>;

function stubFetch(handler: FetchStub) {
  const previous = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;
  return () => {
    globalThis.fetch = previous;
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("shouldTriggerInference needs 5+ messages and a stale run", () => {
  const now = Date.parse("2026-12-03T10:00:00.000Z");
  assert.equal(shouldTriggerInference(null, 5, now), true);
  assert.equal(shouldTriggerInference(null, 4, now), false);
  assert.equal(
    shouldTriggerInference(
      new Date(now - 60_000).toISOString(),
      50,
      now
    ),
    false
  );
  assert.equal(
    shouldTriggerInference(
      new Date(now - 25 * 60 * 60 * 1000).toISOString(),
      5,
      now
    ),
    true
  );
});

test("inferred-labels cache round-trips in memory without storage", () => {
  resetForUser();
  assert.deepEqual(readCachedInferredLabels(), []);
  cacheInferredLabels(["gardening", "cricket"], "2026-12-03T10:00:00.000Z");
  assert.deepEqual(readCachedInferredLabels(), ["gardening", "cricket"]);
  clearCachedInferredLabels();
  assert.deepEqual(readCachedInferredLabels(), []);
});

test("trigger fires once per session and caches model labels", async () => {
  resetForUser();
  let calls = 0;
  const restore = stubFetch(async () => {
    calls += 1;
    return jsonResponse({
      labels: ["gardening", "cricket"],
      source: "model",
      cached: false,
      stored: true,
    });
  });
  try {
    const first = await triggerPersonalisationInference();
    assert.deepEqual(first?.labels, ["gardening", "cricket"]);
    assert.deepEqual(readCachedInferredLabels(), ["gardening", "cricket"]);
    const second = await triggerPersonalisationInference();
    assert.equal(second, null);
    assert.equal(calls, 1);
  } finally {
    restore();
  }
});

test("trigger never throws when fetch fails", async () => {
  resetForUser();
  const restore = stubFetch(async () => {
    throw new Error("network down");
  });
  try {
    assert.equal(await triggerPersonalisationInference(), null);
  } finally {
    restore();
  }
});

test("trigger does not present deterministic fallback labels as inferred", async () => {
  resetForUser();
  clearCachedInferredLabels();
  const restore = stubFetch(async () =>
    jsonResponse({
      labels: ["tomato"],
      source: "deterministic",
      cached: false,
      stored: false,
      reason: "model-failed",
    })
  );
  try {
    assert.equal(await triggerPersonalisationInference(), null);
    assert.deepEqual(readCachedInferredLabels(), []);
  } finally {
    restore();
  }
});

// P2-8 — the cached run time is the server's stamp, never the
// client's clock. A "cached" reply replays labels inferred up to
// 24h ago; stamping now would pretend a fresh run just happened.
test("cached reply caches the server run time, never the client clock (P2-8)", async () => {
  resetForUser();
  clearCachedInferredLabels();
  const serverTime = "2026-12-02T09:00:00.000Z";
  const restore = stubFetch(async () =>
    jsonResponse({
      labels: ["gardening"],
      source: "cached",
      cached: true,
      stored: true,
      updatedAt: serverTime,
    })
  );
  try {
    const result = await triggerPersonalisationInference();
    assert.equal(result?.updatedAt, serverTime);
    assert.equal(readCachedInferredUpdatedAt(), serverTime);
  } finally {
    restore();
  }
});

test("model reply uses the server run time too (P2-8)", async () => {
  resetForUser();
  clearCachedInferredLabels();
  const serverTime = "2026-12-04T10:00:00.000Z";
  const restore = stubFetch(async () =>
    jsonResponse({
      labels: ["gardening", "cricket"],
      source: "model",
      cached: false,
      stored: true,
      updatedAt: serverTime,
    })
  );
  try {
    const result = await triggerPersonalisationInference();
    assert.equal(result?.updatedAt, serverTime);
    assert.equal(readCachedInferredUpdatedAt(), serverTime);
  } finally {
    restore();
  }
});

test("cached reply without a server time marks the run time unknown, not now (P2-8)", async () => {
  resetForUser();
  clearCachedInferredLabels();
  const restore = stubFetch(async () =>
    jsonResponse({
      labels: ["gardening"],
      source: "cached",
      cached: true,
      stored: true,
    })
  );
  try {
    const result = await triggerPersonalisationInference();
    assert.equal(result?.updatedAt, null);
    assert.equal(readCachedInferredUpdatedAt(), null);
  } finally {
    restore();
  }
});

test("counts sync writes once, then skips identical counts", async () => {
  resetForUser();
  const store = emptySignalStore();
  store.templateTaps = { "plan-trip": { count: 2, lastAt: 1000 } };
  store.topicHits = { gardening: { count: 3, lastAt: 2000 } };
  const writes: unknown[] = [];
  const updateProfile = async (
    _userId: string,
    patch: Record<string, unknown>
  ) => {
    writes.push(patch);
    return true;
  };
  const first = await syncPersonalisationCounts(
    "user-1",
    updateProfile as never,
    { store }
  );
  assert.equal(first, true);
  assert.equal(writes.length, 1);
  const second = await syncPersonalisationCounts(
    "user-1",
    updateProfile as never,
    { store }
  );
  assert.equal(second, true);
  assert.equal(writes.length, 1, "identical counts are a no-op");
  const changed = emptySignalStore();
  changed.topicHits = { cricket: { count: 1, lastAt: 3000 } };
  await syncPersonalisationCounts("user-1", updateProfile as never, {
    store: changed,
  });
  assert.equal(writes.length, 2, "changed counts sync again");
});

test("counts sync skips empty counts without a write", async () => {
  resetForUser();
  let writes = 0;
  const ok = await syncPersonalisationCounts(
    "user-1",
    (async () => {
      writes += 1;
      return true;
    }) as never,
    { store: emptySignalStore() }
  );
  assert.equal(ok, true);
  assert.equal(writes, 0);
});

test("Clear clears local + profile, and a failing profile write is tolerated", async () => {
  resetForUser();
  cacheInferredLabels(["gardening"], "2026-12-03T10:00:00.000Z");
  const patches: Record<string, unknown>[] = [];
  await clearPersonalisationData("user-1", (async (
    _userId: string,
    patch: Record<string, unknown>
  ) => {
    patches.push(patch);
    return true;
  }) as never);
  assert.equal(patches.length, 1);
  assert.deepEqual(patches[0]?.inferredInterests, []);
  assert.equal(patches[0]?.personalisationCounts, null);
  // Stamped now, not null — so the next load does not immediately
  // re-infer the same labels back (see clearPersonalisationData).
  assert.equal(typeof patches[0]?.interestsUpdatedAt, "string");
  assert.deepEqual(readCachedInferredLabels(), []);

  // A throwing profile updater must not surface an error.
  await clearPersonalisationData("user-1", (async () => {
    throw new Error("db down");
  }) as never);
});

// P2-5 — the page-hide counts flush must actually land: a plain
// async Supabase .update() can die with the tab, so the keepalive
// path sends a keepalive REST PATCH instead.
test("counts sync with keepalive sends a keepalive PATCH, not the updater (P2-5)", async () => {
  resetForUser();
  const store = emptySignalStore();
  store.templateTaps = { "plan-trip": { count: 2, lastAt: 1000 } };
  const calls: { url: string; init: Record<string, unknown> }[] = [];
  const fetchImpl = (async (
    url: string,
    init?: Record<string, unknown>
  ) => {
    calls.push({ url, init: init ?? {} });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const keepalive = {
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "anon-key",
    accessToken: "user-token",
    fetchImpl,
  };
  let updaterCalls = 0;
  const updater = (async () => {
    updaterCalls += 1;
    return true;
  }) as never;
  const ok = await syncPersonalisationCounts("user-1", updater, {
    store,
    keepalive,
  });
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://example.supabase.co/rest/v1/profiles?id=eq.user-1"
  );
  assert.equal(calls[0].init.method, "PATCH");
  assert.equal(calls[0].init.keepalive, true);
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer user-token");
  assert.equal(headers.apikey, "anon-key");
  const body = JSON.parse(String(calls[0].init.body)) as Record<
    string,
    unknown
  >;
  assert.deepEqual(body.personalisation_counts, {
    templateTaps: { "plan-trip": { count: 2, lastAt: 1000 } },
    topicHits: {},
  });
  assert.equal(updaterCalls, 0, "keepalive success must not also call the updater");
  // Change-guard: a second identical sync is a no-op (no second PATCH).
  assert.equal(
    await syncPersonalisationCounts("user-1", updater, { store, keepalive }),
    true
  );
  assert.equal(calls.length, 1);
});

test("a failed keepalive flush falls back to the updater (P2-5)", async () => {
  resetForUser();
  const store = emptySignalStore();
  store.topicHits = { gardening: { count: 1, lastAt: 2000 } };
  const fetchImpl = (async () =>
    new Response(null, { status: 500 })) as typeof fetch;
  let updaterCalls = 0;
  const ok = await syncPersonalisationCounts(
    "user-1",
    (async () => {
      updaterCalls += 1;
      return true;
    }) as never,
    {
      store,
      keepalive: {
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "anon-key",
        accessToken: "user-token",
        fetchImpl,
      },
    }
  );
  assert.equal(ok, true);
  assert.equal(updaterCalls, 1);
});

test("keepalive without Supabase config falls back to the updater (P2-5)", async () => {
  resetForUser();
  const store = emptySignalStore();
  store.topicHits = { gardening: { count: 1, lastAt: 2000 } };
  let updaterCalls = 0;
  const ok = await syncPersonalisationCounts(
    "user-1",
    (async () => {
      updaterCalls += 1;
      return true;
    }) as never,
    { store, keepalive: true }
  );
  assert.equal(ok, true);
  assert.equal(updaterCalls, 1);
});

test("keepalive send returns false with no Supabase config (P2-5)", async () => {
  assert.equal(
    await sendPersonalisationCountsKeepalive(
      "user-1",
      { templateTaps: {}, topicHits: {} },
      {}
    ),
    false
  );
});

// Per-user personalisation: two accounts on one browser must never
// share inferred labels — each reads only its own key, and the
// in-memory mirror resets when the bound user changes (an SPA
// account switch without a reload cannot leak through memory).
test("two accounts never share the inferred-labels cache (per-user keys)", () => {
  const storage = installStorageStub();
  try {
    setPersonalisationUserId("user-a");
    cacheInferredLabels(["dsa", "resume"], "2026-12-03T10:00:00.000Z");

    setPersonalisationUserId("user-b");
    assert.deepEqual(readCachedInferredLabels(), []);
    assert.equal(readCachedInferredUpdatedAt(), null);
    cacheInferredLabels(["cooking"], "2026-12-04T10:00:00.000Z");

    setPersonalisationUserId("user-a");
    assert.deepEqual(readCachedInferredLabels(), ["dsa", "resume"]);
    assert.equal(
      readCachedInferredUpdatedAt(),
      "2026-12-03T10:00:00.000Z"
    );

    setPersonalisationUserId("user-b");
    assert.deepEqual(readCachedInferredLabels(), ["cooking"]);
    // Each user's bytes live under their own key only.
    assert.ok(storage.raw(userKey("user-a"))?.includes("resume"));
    assert.ok(storage.raw(userKey("user-b"))?.includes("cooking"));
    assert.equal(storage.get(PERSONALISATION_INFERRED_KEY), null);
  } finally {
    setPersonalisationUserId(null);
    storage.uninstall();
  }
});

// Sign-out path: the same clear AuthProvider.signOut calls must
// empty the cache, and the next user still starts empty.
test("sign-out clear empties the cache and the next user starts empty", () => {
  const storage = installStorageStub();
  try {
    setPersonalisationUserId("user-a");
    cacheInferredLabels(["dsa", "resume"], "2026-12-03T10:00:00.000Z");
    clearCachedInferredLabels();
    setPersonalisationUserId(null);
    assert.deepEqual(readCachedInferredLabels(), []);
    setPersonalisationUserId("user-b");
    assert.deepEqual(readCachedInferredLabels(), []);
  } finally {
    setPersonalisationUserId(null);
    storage.uninstall();
  }
});

// The ChatLayout NULL-profile behaviour: a profile with no labels
// overwrites a previously cached non-empty set with [] — "no
// labels" is empty, never "keep whatever is cached".
test("caching an empty label set overwrites a non-empty one (NULL-profile behaviour)", () => {
  resetForUser();
  cacheInferredLabels(["gardening"], "2026-12-03T10:00:00.000Z");
  assert.deepEqual(readCachedInferredLabels(), ["gardening"]);
  cacheInferredLabels([], null);
  assert.deepEqual(readCachedInferredLabels(), []);
  assert.equal(readCachedInferredUpdatedAt(), null);
});

// Unbound = fail closed: with no user bound, reads are empty and
// writes do not persist anything for a later user to read.
test("unbound reads are empty and unbound writes do not persist", () => {
  const storage = installStorageStub();
  try {
    setPersonalisationUserId(null);
    cacheInferredLabels(["gardening"], "2026-12-03T10:00:00.000Z");
    assert.deepEqual(readCachedInferredLabels(), []);
    assert.equal(readCachedInferredUpdatedAt(), null);
    assert.equal(storage.raw(userKey()), null);
    assert.equal(storage.get(PERSONALISATION_INFERRED_KEY), null);
  } finally {
    storage.uninstall();
  }
});

// A1 item 6 — switching the bound user re-arms the once-per-session
// inference trigger: the second user of a shared tab must get their
// own inference run, not inherit the first user's "already
// triggered" flag (which left them with no labels, no "For you").
test("switching the bound user re-arms the once-per-session inference trigger (A1 item 6)", async () => {
  resetForUser();
  let calls = 0;
  const restore = stubFetch(async () => {
    calls += 1;
    return jsonResponse({
      labels: ["gardening"],
      source: "model",
      cached: false,
      stored: true,
    });
  });
  try {
    assert.deepEqual(
      (await triggerPersonalisationInference())?.labels,
      ["gardening"]
    );
    assert.equal(await triggerPersonalisationInference(), null);
    assert.equal(calls, 1);
    setPersonalisationUserId("user-2");
    assert.deepEqual(
      (await triggerPersonalisationInference())?.labels,
      ["gardening"]
    );
    assert.equal(calls, 2, "a new user gets their own inference run");
  } finally {
    restore();
    setPersonalisationUserId(null);
  }
});

// A1 item 6 — the sign-out reset re-arms the trigger too, even
// when no bind change fires (sign-out from a page where ChatLayout
// never mounted).
test("resetPersonalisationProfileSession re-arms the trigger for sign-out (A1 item 6)", async () => {
  resetForUser();
  let calls = 0;
  const restore = stubFetch(async () => {
    calls += 1;
    return jsonResponse({
      labels: ["gardening"],
      source: "model",
      cached: false,
      stored: true,
    });
  });
  try {
    await triggerPersonalisationInference();
    assert.equal(calls, 1);
    resetPersonalisationProfileSession();
    await triggerPersonalisationInference();
    assert.equal(calls, 2);
  } finally {
    restore();
    setPersonalisationUserId(null);
  }
});

// A1 item 7 — the sync change-guard is per user: identical counts
// for a different user must still write (the old module-global
// guard silently skipped B's counts when byte-equal to A's).
test("identical counts sync again for a different user (A1 item 7)", async () => {
  resetForUser();
  const store = emptySignalStore();
  store.topicHits = { gardening: { count: 3, lastAt: 2000 } };
  const writes: string[] = [];
  const updateProfile = async (
    userId: string,
    _patch: Record<string, unknown>
  ) => {
    writes.push(userId);
    return true;
  };
  await syncPersonalisationCounts("user-1", updateProfile as never, {
    store,
  });
  assert.equal(writes.length, 1);
  await syncPersonalisationCounts("user-1", updateProfile as never, {
    store,
  });
  assert.equal(writes.length, 1, "same user, identical counts: still a no-op");
  await syncPersonalisationCounts("user-2", updateProfile as never, {
    store,
  });
  assert.equal(writes.length, 2, "different user, identical counts: must write");
  assert.deepEqual(writes, ["user-1", "user-2"]);
});

// A1 item 44 — Clear removes the legacy bare inferred-labels key
// too, not just the bound per-user key.
test("Clear removes the legacy bare inferred-labels key too (A1 item 44)", () => {
  const storage = installStorageStub();
  try {
    setPersonalisationUserId("user-a");
    cacheInferredLabels(["dsa"], "2026-12-03T10:00:00.000Z");
    storage.set(
      PERSONALISATION_INFERRED_KEY,
      JSON.stringify({ labels: ["stale"], updatedAt: null })
    );
    assert.notEqual(storage.get(PERSONALISATION_INFERRED_KEY), null);
    clearCachedInferredLabels();
    assert.equal(storage.get(PERSONALISATION_INFERRED_KEY), null);
    assert.equal(storage.raw(userKey("user-a")), null);
  } finally {
    setPersonalisationUserId(null);
    storage.uninstall();
  }
});

// A1 item 8 — clearing while unbound sweeps every per-user
// inferred-labels key: sign-out from a page that never bound the
// cache must not leave stored labels behind for the next user.
test("clearing unbound sweeps every per-user inferred-labels key (A1 item 8)", () => {
  const storage = installStorageStub();
  try {
    setPersonalisationUserId("user-a");
    cacheInferredLabels(["dsa"], "2026-12-03T10:00:00.000Z");
    setPersonalisationUserId("user-b");
    cacheInferredLabels(["cooking"], "2026-12-04T10:00:00.000Z");
    // Unbind WITHOUT clearing, as a sign-out from a never-bound
    // page would — both keys are still stored.
    setPersonalisationUserId(null);
    assert.notEqual(storage.raw(userKey("user-a")), null);
    assert.notEqual(storage.raw(userKey("user-b")), null);
    clearCachedInferredLabels();
    assert.equal(storage.raw(userKey("user-a")), null);
    assert.equal(storage.raw(userKey("user-b")), null);
    assert.deepEqual(readCachedInferredLabels(), []);
  } finally {
    setPersonalisationUserId(null);
    storage.uninstall();
  }
});

// A1 item 9 — a successful counts sync records seed attribution
// for that user, so a later seed from the row can be attributed to
// this user on this device.
test("a successful counts sync records seed attribution for that user (A1 item 9)", async () => {
  const storage = installStorageStub();
  try {
    resetForUser();
    const store = emptySignalStore();
    store.topicHits = { gardening: { count: 3, lastAt: 2000 } };
    await syncPersonalisationCounts(
      "user-1",
      (async () => true) as never,
      { store }
    );
    const attribution = readSeedAttribution();
    assert.equal(typeof attribution["user-1"], "string");
    assert.deepEqual(JSON.parse(attribution["user-1"]), {
      templateTaps: {},
      topicHits: { gardening: { count: 3, lastAt: 2000 } },
    });
  } finally {
    storage.uninstall();
  }
});
