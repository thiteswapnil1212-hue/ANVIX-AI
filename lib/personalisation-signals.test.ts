import test from "node:test";
import assert from "node:assert/strict";

import {
  PERSONALISATION_COUNTS_KEY,
  clearSignalStore,
  emptySignalStore,
  isDismissed,
  readSignalStore,
  recentTopicLabels,
  recordDismissed,
  recordShownIds,
  recordTemplateTap,
  recordTopicHit,
  recordTopicHits,
  setSignalStoreUserId,
  topTopicLabels,
} from "./personalisation-signals.ts";

// Fixtures use everyday non-profession topics (gardening, cricket)
// on purpose: labels come from the user's own words, so the tests
// must prove the machinery works for ANY topic, not one audience.

const NOW = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;
const TEST_USER = "user-1";

/** The per-user storage key a bound test user reads/writes. */
function userKey(userId: string = TEST_USER): string {
  return `${PERSONALISATION_COUNTS_KEY}:${userId}`;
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
  };
  const holder = globalThis as unknown as { window?: unknown };
  const prev = holder.window;
  holder.window = { localStorage: stub };
  return {
    get: (key: string) => data.get(key) ?? null,
    raw: (key: string = userKey()) => data.get(key) ?? null,
    corrupt: (key: string = userKey()) =>
      data.set(key, "not json{{{"),
    uninstall: () => {
      if (prev === undefined) delete holder.window;
      else holder.window = prev;
    },
  };
}

/** Bind the store to a test user; call setSignalStoreUserId(null) to unbind. */
function bindUser(userId: string = TEST_USER): void {
  setSignalStoreUserId(userId);
}

function unbindUser(): void {
  setSignalStoreUserId(null);
}

test("signal store never throws without localStorage", () => {
  // Plain node: no window at all.
  const empty = readSignalStore();
  assert.deepEqual(empty.templateTaps, {});
  assert.deepEqual(empty.topicHits, {});
  assert.deepEqual(empty.lastShownIds, []);
  assert.equal(empty.lastShownAt, 0);

  // Records return an in-memory store and do not throw — they just
  // cannot persist without storage.
  const tapped = recordTemplateTap("dsa-practice", NOW);
  assert.equal(tapped.templateTaps["dsa-practice"].count, 1);
  const hit = recordTopicHit("cricket", NOW);
  assert.equal(hit.topicHits["cricket"].count, 1);
  // A fresh read still finds nothing persisted.
  assert.deepEqual(readSignalStore().templateTaps, {});
});

test("signal store round-trips through localStorage", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    recordTemplateTap("dsa-practice", NOW);
    recordTemplateTap("dsa-practice", NOW);
    recordTopicHits(["Cricket", " cricket ", "gardening"], NOW);
    const reread = readSignalStore();
    assert.equal(reread.templateTaps["dsa-practice"].count, 2);
    assert.equal(reread.templateTaps["dsa-practice"].lastAt, NOW);
    assert.equal(reread.topicHits["cricket"].count, 2);
    assert.equal(reread.topicHits["gardening"].count, 1);
    assert.equal(reread.updatedAt, new Date(NOW).toISOString());
    assert.ok(storage.raw()?.includes("dsa-practice"));
    // The bytes live under the bound user's key, never the bare key.
    assert.equal(storage.get(PERSONALISATION_COUNTS_KEY), null);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("signal store tolerates corrupt stored JSON", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    storage.corrupt();
    assert.deepEqual(readSignalStore().templateTaps, {});
    assert.deepEqual(readSignalStore().topicHits, {});
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("recordTopicHit normalises the label before counting", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    recordTopicHit("  Cricket ", NOW);
    recordTopicHit("cricket", NOW);
    assert.equal(readSignalStore().topicHits["cricket"].count, 2);
    assert.equal(readSignalStore().topicHits["Cricket"], undefined);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("topTopicLabels ranks the most-discussed topic first", () => {
  const store = emptySignalStore();
  store.topicHits = {
    cricket: { count: 5, lastAt: NOW },
    gardening: { count: 2, lastAt: NOW },
    biryani: { count: 1, lastAt: NOW },
  };
  assert.deepEqual(topTopicLabels(store, 5, NOW), [
    "cricket",
    "gardening",
    "biryani",
  ]);
  assert.deepEqual(topTopicLabels(store, 2, NOW), [
    "cricket",
    "gardening",
  ]);
});

test("recentTopicLabels returns only topics hit inside the window", () => {
  const store = emptySignalStore();
  store.topicHits = {
    cricket: { count: 3, lastAt: NOW - 2 * HOUR_MS },
    gardening: { count: 2, lastAt: NOW - 26 * HOUR_MS },
    biryani: { count: 1, lastAt: NOW - 30 * 60 * 1000 },
  };
  // Most recent first; gardening (26h ago) falls outside 24h.
  assert.deepEqual(recentTopicLabels(store, 24 * HOUR_MS, NOW), [
    "biryani",
    "cricket",
  ]);
  assert.deepEqual(recentTopicLabels(store, 24 * HOUR_MS, NOW + 25 * HOUR_MS), []);
});

test("recordShownIds remembers the shown set and skips no-op writes", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    const first = recordShownIds(["a", "b", "c"], NOW);
    assert.deepEqual(first.lastShownIds, ["a", "b", "c"]);
    assert.equal(first.lastShownAt, NOW);
    const written = storage.raw();
    // Same set again: no write (raw bytes unchanged).
    recordShownIds(["a", "b", "c"], NOW + 1000);
    assert.equal(storage.raw(), written);
    // A new set writes.
    const moved = recordShownIds(["d", "e"], NOW + 2000);
    assert.deepEqual(moved.lastShownIds, ["d", "e"]);
    assert.equal(moved.lastShownAt, NOW + 2000);
    assert.notEqual(storage.raw(), written);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

// Per-user personalisation: two accounts on one browser must never
// share taps, topics, or dismissals — each reads only its own key.
test("two accounts never share the signal store (per-user keys)", () => {
  const storage = installStorageStub();
  try {
    bindUser("user-a");
    recordTemplateTap("cold-email", NOW);
    recordTopicHit("gardening", NOW);
    recordDismissed("explain-code", NOW);

    bindUser("user-b");
    assert.deepEqual(readSignalStore().templateTaps, {});
    assert.deepEqual(readSignalStore().topicHits, {});
    assert.deepEqual(readSignalStore().dismissedIds, {});
    recordTopicHit("cricket", NOW);

    bindUser("user-a");
    const backToA = readSignalStore();
    assert.equal(backToA.templateTaps["cold-email"].count, 1);
    assert.equal(backToA.topicHits["gardening"].count, 1);
    assert.equal(backToA.topicHits["cricket"], undefined);
    assert.equal(isDismissed(backToA, "explain-code"), true);

    bindUser("user-b");
    const backToB = readSignalStore();
    assert.equal(backToB.topicHits["cricket"].count, 1);
    assert.equal(backToB.topicHits["gardening"], undefined);
    assert.equal(backToB.templateTaps["cold-email"], undefined);
    // Each user's bytes live under their own key only.
    assert.ok(storage.raw(userKey("user-a"))?.includes("gardening"));
    assert.ok(storage.raw(userKey("user-b"))?.includes("cricket"));
    assert.equal(storage.get(PERSONALISATION_COUNTS_KEY), null);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

// Sign-out path: the same clear AuthProvider.signOut calls must
// empty the store, and the next user still starts empty.
test("sign-out clear empties the store and the next user starts empty", () => {
  const storage = installStorageStub();
  try {
    bindUser("user-a");
    recordTemplateTap("cold-email", NOW);
    recordTopicHit("gardening", NOW);
    clearSignalStore();
    assert.deepEqual(readSignalStore().templateTaps, {});
    assert.deepEqual(readSignalStore().topicHits, {});
    bindUser("user-b");
    assert.deepEqual(readSignalStore().templateTaps, {});
    assert.deepEqual(readSignalStore().topicHits, {});
  } finally {
    unbindUser();
    storage.uninstall();
  }
});
