import test from "node:test";
import assert from "node:assert/strict";

import {
  PERSONALISATION_COUNTS_KEY,
  emptySignalStore,
  readSignalStore,
  recentTopicLabels,
  recordShownIds,
  recordTemplateTap,
  recordTopicHit,
  recordTopicHits,
  topTopicLabels,
} from "./personalisation-signals.ts";

// Fixtures use everyday non-profession topics (gardening, cricket)
// on purpose: labels come from the user's own words, so the tests
// must prove the machinery works for ANY topic, not one audience.

const NOW = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;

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
    raw: () => data.get(PERSONALISATION_COUNTS_KEY) ?? null,
    corrupt: () => data.set(PERSONALISATION_COUNTS_KEY, "not json{{{"),
    uninstall: () => {
      if (prev === undefined) delete holder.window;
      else holder.window = prev;
    },
  };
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
  } finally {
    storage.uninstall();
  }
});

test("signal store tolerates corrupt stored JSON", () => {
  const storage = installStorageStub();
  try {
    storage.corrupt();
    assert.deepEqual(readSignalStore().templateTaps, {});
    assert.deepEqual(readSignalStore().topicHits, {});
  } finally {
    storage.uninstall();
  }
});

test("recordTopicHit normalises the label before counting", () => {
  const storage = installStorageStub();
  try {
    recordTopicHit("  Cricket ", NOW);
    recordTopicHit("cricket", NOW);
    assert.equal(readSignalStore().topicHits["cricket"].count, 2);
    assert.equal(readSignalStore().topicHits["Cricket"], undefined);
  } finally {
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
    storage.uninstall();
  }
});
