import test from "node:test";
import assert from "node:assert/strict";

import {
  ARM_STATS_SURFACE,
  armStatsRowsForSync,
  deleteArmStats,
  fetchArmStatsRows,
  resetArmStatsSyncSession,
  restoreArmStats,
  sendArmStatsKeepalive,
  syncArmStats,
  type ArmStatsRow,
} from "./ranking-bandit-sync.ts";
import {
  emptySignalStore,
  readSignalStore,
  recordArmShown,
  recordBanditEvent,
  recordSeedAttribution,
  recordTemplateTap,
  setSignalStoreUserId,
} from "./personalisation-signals.ts";

// RL P2 sync pins: the cloud mirror for the bandit ledger. The
// fake is a stub fetch (same style as the counts-keepalive tests in
// personalisation-profile.test.ts) plus the same in-memory
// localStorage stub the signals tests use — behavioural pins on the
// request and the stored bytes, not source text. No jsdom, no real
// Supabase project.

const NOW = 1_800_000_000_000;
const TEST_USER = "user-1";
const SUPABASE_URL = "https://example.supabase.co";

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
    uninstall: () => {
      if (prev === undefined) delete holder.window;
      else holder.window = prev;
    },
  };
}

/** Fresh stub + bound user + cleared sync guard for one test. */
function setup(t: { after: (fn: () => void) => void }) {
  const storage = installStorageStub();
  setSignalStoreUserId(TEST_USER);
  resetArmStatsSyncSession();
  t.after(() => {
    storage.uninstall();
    setSignalStoreUserId(null);
    resetArmStatsSyncSession();
  });
  return storage;
}

/** The stub-fetch options every sync test passes (no live env). */
function syncOptions(
  fetchImpl: typeof fetch,
  accessToken = "user-token"
) {
  return {
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: "anon-key",
    accessToken,
    fetchImpl,
  };
}

interface CapturedCall {
  url: string;
  init: Record<string, unknown>;
}

/** A stub fetch that records calls and answers `ok` (or `status`). */
function captureFetch(
  calls: CapturedCall[],
  status = 200,
  jsonBody: unknown = null
): typeof fetch {
  return (async (url: string, init?: Record<string, unknown>) => {
    calls.push({ url, init: init ?? {} });
    if (jsonBody !== null) {
      return new Response(JSON.stringify(jsonBody), { status });
    }
    return new Response(null, { status });
  }) as typeof fetch;
}

/** One arm with a tap (ledger + impressions + template tap). */
function seedOneArm(): void {
  recordArmShown(["dsa-practice"], NOW);
  recordTemplateTap("dsa-practice", NOW);
}

test("armStatsRowsForSync builds one row per ledger/impression arm", () => {
  const store = emptySignalStore();
  store.armStats = {
    "dsa-practice": { successes: 2, failures: 0.1, updatedAt: NOW },
  };
  store.armImpressions = {
    "dsa-practice": { count: 12, lastAt: NOW },
    // Shown once, never re-rendered: impressions, no ledger entry.
    "resume-review": { count: 3, lastAt: NOW - 1000 },
  };
  store.templateTaps = {
    "dsa-practice": { count: 2, lastAt: NOW },
  };
  const rows = armStatsRowsForSync(store, TEST_USER, NOW);
  assert.equal(rows.length, 2);
  const dsa = rows.find((row) => row.arm_id === "dsa-practice");
  assert.deepEqual(dsa, {
    user_id: TEST_USER,
    surface: ARM_STATS_SURFACE,
    arm_id: "dsa-practice",
    successes: 2,
    failures: 0.1,
    impressions: 12,
    taps: 2,
    last_event_at: new Date(NOW).toISOString(),
    updated_at: new Date(NOW).toISOString(),
  });
  const resume = rows.find((row) => row.arm_id === "resume-review");
  assert.equal(resume?.successes, 0);
  assert.equal(resume?.failures, 0);
  assert.equal(resume?.impressions, 3);
  assert.equal(resume?.taps, 0);
  // No user, no rows — an unbound sync never writes for a stranger.
  assert.deepEqual(armStatsRowsForSync(store, "", NOW), []);
});

test("armStatsRowsForSync skips dynamic chip ids", () => {
  const store = emptySignalStore();
  store.armStats = {
    "dynamic:cricket": { successes: 1, failures: 0, updatedAt: NOW },
  };
  store.armImpressions = {
    "dynamic:cricket": { count: 1, lastAt: NOW },
  };
  assert.deepEqual(armStatsRowsForSync(store, TEST_USER, NOW), []);
});

test("syncArmStats upserts rows with a keepalive POST (RL P2)", async (t) => {
  setup(t);
  seedOneArm();
  const calls: CapturedCall[] = [];
  const ok = await syncArmStats(TEST_USER, {
    keepalive: syncOptions(captureFetch(calls)),
  });
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    `${SUPABASE_URL}/rest/v1/ranking_arm_stats?on_conflict=user_id,surface,arm_id`
  );
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.keepalive, true);
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer user-token");
  assert.equal(headers.apikey, "anon-key");
  assert.equal(
    headers.Prefer,
    "resolution=merge-duplicates,return=minimal"
  );
  const rows = JSON.parse(String(calls[0].init.body)) as ArmStatsRow[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user_id, TEST_USER);
  assert.equal(rows[0].surface, ARM_STATS_SURFACE);
  assert.equal(rows[0].arm_id, "dsa-practice");
  assert.equal(rows[0].successes, 1);
  assert.equal(rows[0].impressions, 1);
  assert.equal(rows[0].taps, 1);
});

test("syncArmStats skips an empty ledger without a fetch", async (t) => {
  setup(t);
  const calls: CapturedCall[] = [];
  const ok = await syncArmStats(TEST_USER, {
    keepalive: syncOptions(captureFetch(calls)),
  });
  assert.equal(ok, true);
  assert.equal(calls.length, 0);
});

test("syncArmStats is change-guarded; a new event syncs again", async (t) => {
  setup(t);
  seedOneArm();
  const calls: CapturedCall[] = [];
  const options = syncOptions(captureFetch(calls));
  assert.equal(await syncArmStats(TEST_USER, { keepalive: options }), true);
  assert.equal(calls.length, 1);
  assert.equal(await syncArmStats(TEST_USER, { keepalive: options }), true);
  assert.equal(calls.length, 1, "identical rows are a no-op");
  recordBanditEvent("dsa-practice", "dismiss", NOW + 1000);
  assert.equal(await syncArmStats(TEST_USER, { keepalive: options }), true);
  assert.equal(calls.length, 2, "changed rows sync again");
});

test("syncArmStats returns false with no env and never fetches", async (t) => {
  setup(t);
  seedOneArm();
  const calls: CapturedCall[] = [];
  // No supabaseUrl / anonKey / token anywhere (the test env sets
  // none): the sync must fail closed without touching the network.
  const ok = await syncArmStats(TEST_USER, {
    keepalive: { fetchImpl: captureFetch(calls) },
  });
  assert.equal(ok, false);
  assert.equal(calls.length, 0);
});

test("syncArmStats returns false when the keepalive fails, and retries", async (t) => {
  setup(t);
  seedOneArm();
  const calls: CapturedCall[] = [];
  const failing = syncOptions(captureFetch(calls, 500));
  assert.equal(await syncArmStats(TEST_USER, { keepalive: failing }), false);
  assert.equal(calls.length, 1);
  // A failed flush must not set the change-guard: the next attempt
  // goes out again instead of silently skipping.
  const succeeding = syncOptions(captureFetch(calls, 200));
  assert.equal(
    await syncArmStats(TEST_USER, { keepalive: succeeding }),
    true
  );
  assert.equal(calls.length, 2);
});

test("syncArmStats with keepalive:false does not fetch", async (t) => {
  setup(t);
  seedOneArm();
  const calls: CapturedCall[] = [];
  const ok = await syncArmStats(TEST_USER, {
    keepalive: false,
  });
  assert.equal(ok, false);
  assert.equal(calls.length, 0);
});

test("sendArmStatsKeepalive refuses an empty row set", async () => {
  const calls: CapturedCall[] = [];
  const ok = await sendArmStatsKeepalive(
    TEST_USER,
    [],
    syncOptions(captureFetch(calls))
  );
  assert.equal(ok, false);
  assert.equal(calls.length, 0);
});

test("restoreArmStats seeds an empty ledger from cloud rows", async (t) => {
  setup(t);
  const cloudRows = [
    {
      arm_id: "dsa-practice",
      successes: 4,
      failures: 0.2,
      impressions: 60,
      taps: 4,
      updated_at: new Date(NOW).toISOString(),
    },
    {
      arm_id: "resume-review",
      successes: 1,
      failures: 1,
      impressions: 40,
      taps: 1,
      updated_at: new Date(NOW - 1000).toISOString(),
    },
  ];
  const calls: CapturedCall[] = [];
  const ok = await restoreArmStats(
    TEST_USER,
    syncOptions(captureFetch(calls, 200, cloudRows))
  );
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, "GET");
  assert.ok(
    calls[0].url.startsWith(
      `${SUPABASE_URL}/rest/v1/ranking_arm_stats?user_id=eq.${TEST_USER}&surface=eq.${ARM_STATS_SURFACE}`
    )
  );
  const store = readSignalStore();
  assert.deepEqual(store.armStats["dsa-practice"], {
    successes: 4,
    failures: 0.2,
    updatedAt: NOW,
  });
  assert.deepEqual(store.armImpressions["dsa-practice"], {
    count: 60,
    lastAt: NOW,
  });
  assert.deepEqual(store.armImpressions["resume-review"], {
    count: 40,
    lastAt: NOW - 1000,
  });
});

test("restoreArmStats refuses the seed on an unattributed device (A1 item 9)", async (t) => {
  setup(t);
  // This device handled another user, never this one: the rows
  // cannot be attributed to this user here (the poisoned-row shape).
  recordSeedAttribution("user-2", "{}");
  const cloudRows = [
    {
      arm_id: "dsa-practice",
      successes: 4,
      failures: 0,
      impressions: 60,
      taps: 4,
      updated_at: new Date(NOW).toISOString(),
    },
  ];
  const ok = await restoreArmStats(
    TEST_USER,
    syncOptions(captureFetch([], 200, cloudRows))
  );
  assert.equal(ok, false);
  assert.deepEqual(readSignalStore().armStats, {});
});

test("restoreArmStats returns false when the fetch fails", async (t) => {
  setup(t);
  const ok = await restoreArmStats(
    TEST_USER,
    syncOptions(captureFetch([], 500))
  );
  assert.equal(ok, false);
  assert.deepEqual(readSignalStore().armStats, {});
});

test("fetchArmStatsRows skips malformed rows, never trusts them", async (t) => {
  setup(t);
  const cloudRows = [
    {
      arm_id: "dsa-practice",
      successes: 2,
      failures: 0,
      impressions: 10,
      taps: 2,
      updated_at: new Date(NOW).toISOString(),
    },
    // Dynamic id: a topic, not an arm.
    {
      arm_id: "dynamic:cricket",
      successes: 1,
      failures: 0,
      impressions: 1,
      taps: 1,
      updated_at: new Date(NOW).toISOString(),
    },
    // Negative successes.
    {
      arm_id: "resume-review",
      successes: -1,
      failures: 0,
      impressions: 1,
      taps: 0,
      updated_at: new Date(NOW).toISOString(),
    },
    // Unparseable timestamp.
    {
      arm_id: "interview-prep",
      successes: 1,
      failures: 0,
      impressions: 1,
      taps: 1,
      updated_at: "not-a-date",
    },
    "not-an-object",
  ];
  const rows = await fetchArmStatsRows(
    TEST_USER,
    syncOptions(captureFetch([], 200, cloudRows))
  );
  assert.deepEqual(rows, [
    {
      armId: "dsa-practice",
      successes: 2,
      failures: 0,
      impressions: 10,
      updatedAt: NOW,
    },
  ]);
});

test("deleteArmStats sends a DELETE for the user (RL P2 Clear)", async (t) => {
  setup(t);
  const calls: CapturedCall[] = [];
  const ok = await deleteArmStats(
    TEST_USER,
    syncOptions(captureFetch(calls))
  );
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    `${SUPABASE_URL}/rest/v1/ranking_arm_stats?user_id=eq.${TEST_USER}`
  );
  assert.equal(calls[0].init.method, "DELETE");
  assert.equal(calls[0].init.keepalive, true);
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer user-token");
});

test("deleteArmStats returns false with no env and never fetches", async (t) => {
  setup(t);
  const calls: CapturedCall[] = [];
  const ok = await deleteArmStats(TEST_USER, {
    fetchImpl: captureFetch(calls),
  });
  assert.equal(ok, false);
  assert.equal(calls.length, 0);
});
