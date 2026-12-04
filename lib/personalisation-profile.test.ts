import test from "node:test";
import assert from "node:assert/strict";

import {
  cacheInferredLabels,
  clearCachedInferredLabels,
  clearPersonalisationData,
  readCachedInferredLabels,
  readCachedInferredUpdatedAt,
  resetPersonalisationProfileSession,
  sendPersonalisationCountsKeepalive,
  shouldTriggerInference,
  syncPersonalisationCounts,
  triggerPersonalisationInference,
} from "./personalisation-profile.ts";
import { emptySignalStore } from "./personalisation-signals.ts";

// The suite has no jsdom: localStorage is absent here, so the cache
// tests pin the in-memory path (the storage path is the same code
// behind a `typeof window` guard) and the trigger tests stub the
// global fetch (the generate.test.ts pattern).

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
  resetPersonalisationProfileSession();
  assert.deepEqual(readCachedInferredLabels(), []);
  cacheInferredLabels(["gardening", "cricket"], "2026-12-03T10:00:00.000Z");
  assert.deepEqual(readCachedInferredLabels(), ["gardening", "cricket"]);
  clearCachedInferredLabels();
  assert.deepEqual(readCachedInferredLabels(), []);
});

test("trigger fires once per session and caches model labels", async () => {
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
  resetPersonalisationProfileSession();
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
