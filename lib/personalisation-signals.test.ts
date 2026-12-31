import test from "node:test";
import assert from "node:assert/strict";

import {
  PERSONALISATION_COUNTS_KEY,
  PERSONALISATION_SEED_KEY,
  clearSignalStore,
  consumeChipSource,
  emptySignalStore,
  isDismissed,
  readSeedAttribution,
  readSignalStore,
  recentTopicLabels,
  recordArmShown,
  recordBanditEvent,
  recordChipSource,
  recordDismissed,
  recordSeedAttribution,
  recordShownIds,
  recordTemplateTap,
  recordTopicHits,
  seedSignalCounts,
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
  const hit = recordTopicHits(["cricket"], NOW);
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

test("recordTopicHits normalises the label before counting", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    recordTopicHits(["  Cricket "], NOW);
    recordTopicHits(["cricket"], NOW);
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

test("topTopicLabels drops stale filler keys and subsumed labels (A4 item 11)", () => {
  // Stored keys pre-date the Q2-5 filter (the QA panel showed
  // exactly these): they must never surface again, and "cycles"
  // must not sit next to "pomodoro cycles".
  const store = emptySignalStore();
  store.topicHits = {
    one: { count: 4, lastAt: NOW },
    check: { count: 5, lastAt: NOW },
    qa2: { count: 7, lastAt: NOW },
    break: { count: 3, lastAt: NOW },
    cycles: { count: 3, lastAt: NOW },
    "pomodoro cycles": { count: 2, lastAt: NOW },
    cricket: { count: 1, lastAt: NOW },
  };
  assert.deepEqual(topTopicLabels(store, 5, NOW), [
    "pomodoro cycles",
    "cricket",
  ]);
});

test("topTopicLabels merges keys that clean to one label (A4 item 11)", () => {
  const store = emptySignalStore();
  store.topicHits = {
    "cricket.": { count: 2, lastAt: NOW },
    cricket: { count: 3, lastAt: NOW },
    gardening: { count: 1, lastAt: NOW },
  };
  assert.deepEqual(topTopicLabels(store, 5, NOW), [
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
    recordTopicHits(["gardening"], NOW);
    recordDismissed("explain-code", NOW);

    bindUser("user-b");
    assert.deepEqual(readSignalStore().templateTaps, {});
    assert.deepEqual(readSignalStore().topicHits, {});
    assert.deepEqual(readSignalStore().dismissedIds, {});
    recordTopicHits(["cricket"], NOW);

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
    recordTopicHits(["gardening"], NOW);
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

// A1 item 8 — clearing the store while unbound sweeps every
// per-user counts key: sign-out from a page that never bound the
// store must not leave stored counts behind for the next user.
test("clearing the store unbound sweeps every per-user counts key (A1 item 8)", () => {
  const storage = installStorageStub();
  try {
    bindUser("user-a");
    recordTemplateTap("cold-email", NOW);
    bindUser("user-b");
    recordTopicHits(["cricket"], NOW);
    // Unbind WITHOUT clearing, as a sign-out from a never-bound
    // page would — both keys are still stored.
    unbindUser();
    assert.notEqual(storage.raw(userKey("user-a")), null);
    assert.notEqual(storage.raw(userKey("user-b")), null);
    clearSignalStore();
    assert.equal(storage.raw(userKey("user-a")), null);
    assert.equal(storage.raw(userKey("user-b")), null);
    assert.deepEqual(readSignalStore().templateTaps, {});
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

// A1 item 9 — the seed gate. The counts shape used below is a
// foreign row: the profile row of a user this device never handled.
const FOREIGN_COUNTS = {
  templateTaps: {},
  topicHits: { photosynthesis: { count: 7, lastAt: 1000 } },
};

test("seed from a fresh device succeeds with no attribution yet (A1 item 9)", () => {
  const storage = installStorageStub();
  try {
    bindUser("user-a");
    assert.equal(
      seedSignalCounts(FOREIGN_COUNTS, { userId: "user-a" }),
      true
    );
    assert.equal(
      readSignalStore().topicHits["photosynthesis"]?.count,
      7
    );
    // Seeding records attribution for this user.
    assert.equal(
      typeof readSeedAttribution()["user-a"],
      "string"
    );
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("seed refuses a foreign row when this device only ever saw another user (A1 item 9)", () => {
  const storage = installStorageStub();
  try {
    // This device handled counts for user-a only (a prior sync).
    recordSeedAttribution(
      "user-a",
      JSON.stringify({
        templateTaps: {},
        topicHits: { gardening: { count: 3, lastAt: 2000 } },
      })
    );
    bindUser("user-b");
    assert.equal(readSignalStore().topicHits["photosynthesis"], undefined);
    assert.equal(
      seedSignalCounts(FOREIGN_COUNTS, { userId: "user-b" }),
      false,
      "user-b's row cannot be attributed to user-b on this device"
    );
    assert.deepEqual(readSignalStore().topicHits, {});
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("seed allows the same user again, even when the row moved (A1 item 9)", () => {
  const storage = installStorageStub();
  try {
    recordSeedAttribution(
      "user-a",
      JSON.stringify({
        templateTaps: {},
        topicHits: { gardening: { count: 3, lastAt: 2000 } },
      })
    );
    bindUser("user-a");
    // The row's counts changed on another device — a legitimate
    // cross-device update must still seed.
    assert.equal(
      seedSignalCounts(
        {
          templateTaps: {},
          topicHits: { cricket: { count: 1, lastAt: 3000 } },
        },
        { userId: "user-a" }
      ),
      true
    );
    assert.equal(readSignalStore().topicHits["cricket"]?.count, 1);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("seed allows a second seen user, and attribution survives a corrupt marker (A1 item 9)", () => {
  const storage = installStorageStub();
  try {
    recordSeedAttribution("user-a", JSON.stringify({}));
    recordSeedAttribution("user-b", JSON.stringify({}));
    bindUser("user-b");
    assert.equal(
      seedSignalCounts(FOREIGN_COUNTS, { userId: "user-b" }),
      true
    );
    // A corrupt attribution marker fails open to "fresh device".
    storage.set(PERSONALISATION_SEED_KEY, "not json{{{");
    assert.deepEqual(readSeedAttribution(), {});
    bindUser("user-c");
    assert.equal(
      seedSignalCounts(FOREIGN_COUNTS, { userId: "user-c" }),
      true
    );
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("seed without a userId keeps the old ungated behaviour (A1 item 9)", () => {
  const storage = installStorageStub();
  try {
    recordSeedAttribution("user-a", JSON.stringify({}));
    bindUser("user-b");
    assert.equal(seedSignalCounts(FOREIGN_COUNTS), true);
    assert.equal(
      readSignalStore().topicHits["photosynthesis"]?.count,
      7
    );
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

// ------------------------------------------------------------ RL P1 bandit ledger

test("bandit tap and dismiss feed the ledger, dynamic ids do not", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    const tapped = recordTemplateTap("dsa-practice", NOW);
    assert.equal(tapped.armStats["dsa-practice"].successes, 1);
    assert.equal(tapped.armStats["dsa-practice"].failures, 0);
    assert.equal(tapped.armStats["dsa-practice"].updatedAt, NOW);

    // A dynamic chip tap still counts as a tap (existing
    // behaviour) but is not a template arm — no ledger entry.
    const dynamic = recordTemplateTap("dynamic:gardening", NOW);
    assert.equal(dynamic.templateTaps["dynamic:gardening"].count, 1);
    assert.equal(dynamic.armStats["dynamic:gardening"], undefined);

    const dismissed = recordDismissed("dsa-practice", NOW);
    assert.equal(dismissed.armStats["dsa-practice"].successes, 1);
    assert.equal(dismissed.armStats["dsa-practice"].failures, 1);

    const dynamicDismiss = recordDismissed("dynamic:gardening", NOW);
    assert.equal(dynamicDismiss.armStats["dynamic:gardening"], undefined);

    const followed = recordBanditEvent(
      "dsa-practice",
      "follow-through",
      NOW
    );
    assert.equal(followed.armStats["dsa-practice"].successes, 2);

    // Empty and dynamic ids are no-ops — the store is untouched.
    const before = readSignalStore();
    recordBanditEvent("", "tap", NOW);
    recordBanditEvent("dynamic:gardening", "tap", NOW);
    assert.deepEqual(readSignalStore().armStats, before.armStats);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("bandit sums decay forward between events", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    const TAU_MS = 14 * 24 * 60 * 60 * 1000;
    recordTemplateTap("dsa-practice", NOW);
    const later = recordTemplateTap("dsa-practice", NOW + TAU_MS);
    const expected = 1 * Math.exp(-1) + 1;
    assert.ok(
      Math.abs(
        later.armStats["dsa-practice"].successes - expected
      ) < 1e-9
    );
    assert.equal(later.armStats["dsa-practice"].updatedAt, NOW + TAU_MS);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("recordArmShown bumps impressions and logs ignores for the previous slate", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    const T0 = NOW;
    const T_TAP = NOW + 30 * 60 * 1000;
    const T1 = NOW + 60 * 60 * 1000;
    const T2 = NOW + 2 * 60 * 60 * 1000;

    // Render 1: slate shown (mirrors the ChatLayout effect order —
    // recordArmShown first, then recordShownIds).
    const first = recordArmShown(["dsa-practice", "mock-interview-question"], T0);
    assert.equal(first.armImpressions["dsa-practice"].count, 1);
    assert.equal(first.armImpressions["mock-interview-question"].count, 1);
    assert.deepEqual(first.armStats, {});
    recordShownIds(["dsa-practice", "mock-interview-question"], T0);

    // The user taps one chip, then the slate re-ranks.
    recordTemplateTap("dsa-practice", T_TAP);
    const second = recordArmShown(
      ["aptitude-practice", "writing"],
      T1
    );
    // The tapped chip is not an ignore (its tap entry exists from
    // the tap itself, but with zero failures); the untapped one
    // is (+0.1).
    assert.equal(second.armStats["dsa-practice"].successes, 1);
    assert.equal(second.armStats["dsa-practice"].failures, 0);
    assert.ok(
      Math.abs(
        second.armStats["mock-interview-question"].failures - 0.1
      ) < 1e-9
    );
    assert.equal(second.armImpressions["aptitude-practice"].count, 1);
    assert.equal(second.armImpressions["writing"].count, 1);
    recordShownIds(["aptitude-practice", "writing"], T1);

    // Same slate again: no new impressions, no new ignores.
    const third = recordArmShown(["writing", "aptitude-practice"], T2);
    assert.equal(third.armImpressions["aptitude-practice"].count, 1);
    assert.ok(
      Math.abs(
        third.armStats["mock-interview-question"].failures - 0.1
      ) < 1e-9
    );
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("chip source is one-shot and prunes stale entries", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    const recorded = recordChipSource("conv-1", "dsa-practice", NOW);
    assert.deepEqual(recorded.pendingFollowThrough["conv-1"], {
      chipId: "dsa-practice",
      createdAt: NOW,
    });
    assert.deepEqual(consumeChipSource("conv-1"), {
      chipId: "dsa-practice",
      createdAt: NOW,
    });
    assert.equal(consumeChipSource("conv-1"), null);

    // Dynamic chips are topics, not arms — never recorded.
    recordChipSource("conv-2", "dynamic:gardening", NOW);
    assert.equal(
      readSignalStore().pendingFollowThrough["conv-2"],
      undefined
    );

    // An entry older than the 24h window is pruned when a new one lands.
    recordChipSource("conv-old", "dsa-practice", NOW - 25 * 60 * 60 * 1000);
    recordChipSource("conv-new", "writing", NOW);
    const pending = readSignalStore().pendingFollowThrough;
    assert.equal(pending["conv-old"], undefined);
    assert.equal(pending["conv-new"].chipId, "writing");
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("bandit fields are per-user, fail closed unbound, and wiped by Clear", () => {
  const storage = installStorageStub();
  try {
    bindUser("user-a");
    recordTemplateTap("dsa-practice", NOW);
    recordArmShown(["dsa-practice", "writing"], NOW);
    recordChipSource("conv-1", "dsa-practice", NOW);

    bindUser("user-b");
    assert.deepEqual(readSignalStore().armStats, {});
    assert.deepEqual(readSignalStore().armImpressions, {});
    assert.deepEqual(readSignalStore().pendingFollowThrough, {});

    // Unbound writes no-op: user-a's ledger survives untouched.
    unbindUser();
    recordArmShown(["dsa-practice"], NOW);
    recordBanditEvent("dsa-practice", "tap", NOW);
    bindUser("user-a");
    assert.equal(readSignalStore().armStats["dsa-practice"].successes, 1);
    assert.equal(
      readSignalStore().armImpressions["dsa-practice"].count,
      1
    );

    const cleared = clearSignalStore();
    assert.deepEqual(cleared.armImpressions, {});
    assert.deepEqual(cleared.armStats, {});
    assert.deepEqual(cleared.pendingFollowThrough, {});
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("stored JSON from before RL P1 (no bandit fields) still reads", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    storage.set(
      userKey(),
      JSON.stringify({
        templateTaps: { "cold-email": { count: 2, lastAt: NOW } },
        topicHits: {},
        dismissedIds: {},
        lastShownIds: ["cold-email"],
        lastShownAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      })
    );
    const store = readSignalStore();
    assert.equal(store.templateTaps["cold-email"].count, 2);
    assert.deepEqual(store.armImpressions, {});
    assert.deepEqual(store.armStats, {});
    assert.deepEqual(store.pendingFollowThrough, {});

    // Malformed bandit fields are dropped, not trusted.
    storage.set(
      userKey(),
      JSON.stringify({
        templateTaps: {},
        topicHits: {},
        dismissedIds: {},
        lastShownIds: [],
        lastShownAt: 0,
        armImpressions: { "dsa-practice": "garbage" },
        armStats: {
          "dsa-practice": { successes: "lots", failures: -1 },
          writing: { successes: 2, failures: 0.5, updatedAt: NOW },
        },
        pendingFollowThrough: {
          "conv-1": { chipId: 42, createdAt: "soon" },
        },
        updatedAt: new Date(NOW).toISOString(),
      })
    );
    const reread = readSignalStore();
    assert.deepEqual(reread.armImpressions, {});
    assert.deepEqual(reread.armStats, {
      writing: { successes: 2, failures: 0.5, updatedAt: NOW },
    });
    assert.deepEqual(reread.pendingFollowThrough, {});
  } finally {
    unbindUser();
    storage.uninstall();
  }
});
