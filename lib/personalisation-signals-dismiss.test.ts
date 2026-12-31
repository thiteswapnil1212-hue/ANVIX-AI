import test from "node:test";
import assert from "node:assert/strict";

import {
  PERSONALISATION_COUNTS_KEY,
  clearSignalStore,
  dismissedIdList,
  emptySignalStore,
  isDismissed,
  readSignalStore,
  recordDismissed,
  recordTopicHits,
  recordShownIds,
  recordTemplateTap,
  seedSignalCounts,
  setSignalStoreUserId,
} from "./personalisation-signals.ts";
import {
  freshRank,
  freshScore,
  scoreItem,
} from "./personalisation.ts";

// P2 dismiss + transparency (2026-12-03): a dismissed suggestion
// sinks below the general set and stays there until the store is
// cleared. Fixtures use everyday non-profession topics (gardening,
// cricket) on purpose — the machinery must work for ANY topic.

const NOW = 1_800_000_000_000;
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
    raw: (key: string = userKey()) => data.get(key) ?? null,
    writeRawJson: (json: string, key: string = userKey()) =>
      data.set(key, json),
    uninstall: () => {
      if (prev === undefined) delete holder.window;
      else holder.window = prev;
    },
  };
}

/** Bind the store to a test user; call unbindUser() to unbind. */
function bindUser(userId: string = TEST_USER): void {
  setSignalStoreUserId(userId);
}

function unbindUser(): void {
  setSignalStoreUserId(null);
}

test("dismissed ids round-trip through localStorage", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    const after = recordDismissed("cold-email", NOW);
    assert.equal(isDismissed(after, "cold-email"), true);
    assert.equal(isDismissed(after, "explain-code"), false);
    assert.deepEqual(dismissedIdList(after), ["cold-email"]);

    const reread = readSignalStore();
    assert.equal(isDismissed(reread, "cold-email"), true);
    assert.deepEqual(reread.dismissedIds, {
      "cold-email": { at: NOW },
    });

    // A second dismissal appends; the first stays dismissed.
    recordDismissed("explain-code", NOW + 1000);
    assert.deepEqual(dismissedIdList(readSignalStore()), [
      "cold-email",
      "explain-code",
    ]);
    // Dismissing again only moves the timestamp, it never undoes.
    recordDismissed("cold-email", NOW + 2000);
    const again = readSignalStore();
    assert.equal(isDismissed(again, "cold-email"), true);
    assert.equal(again.dismissedIds["cold-email"].at, NOW + 2000);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("dismiss helpers never throw without localStorage", () => {
  // Plain node: no window at all.
  const dismissed = recordDismissed("cold-email", NOW);
  assert.equal(isDismissed(dismissed, "cold-email"), true);
  assert.deepEqual(dismissedIdList(dismissed), ["cold-email"]);
  assert.deepEqual(isDismissed(emptySignalStore(), "cold-email"), false);
  assert.deepEqual(dismissedIdList(emptySignalStore()), []);
  const cleared = clearSignalStore();
  assert.deepEqual(cleared.templateTaps, {});
  assert.deepEqual(cleared.dismissedIds, {});
  // A fresh read still finds nothing persisted.
  assert.deepEqual(readSignalStore().dismissedIds, {});
});

test("a dismissed item scores below an equal untapped item", () => {
  const plain = scoreItem({
    id: "explain-code",
    text: "Explain code gardening",
    labels: ["gardening"],
    now: NOW,
  });
  const dismissed = scoreItem({
    id: "cold-email",
    text: "Write a cold email gardening",
    labels: ["gardening"],
    dismissedIds: ["cold-email"],
    now: NOW,
  });
  // Same label match, same (zero) usage — the dismiss penalty alone
  // puts the dismissed item below the untapped one.
  assert.ok(dismissed < plain);
  // And below the general set: a cold-start item scores 0.
  assert.ok(dismissed < 0);

  // freshRank never explore-picks a dismissed item back in.
  const ranked = freshRank({
    items: [
      { id: "cold-email", text: "Write a cold email gardening" },
      { id: "explain-code", text: "Explain code gardening" },
      { id: "dsa-practice", text: "Practise cricket drills" },
    ],
    labels: ["gardening"],
    taps: {},
    dismissedIds: ["cold-email"],
    limit: 2,
    seed: 7,
    now: NOW,
  });
  assert.ok(!ranked.some((item) => item.id === "cold-email"));
});

test("a dismissed chip never makes the fresh top 6", () => {
  // Six untapped items + one dismissed: the dismissed one must not
  // take a slot in the fresh mix. The scorer penalty alone does not
  // guarantee that — freshRank's exploration picks favour unseen
  // items, and a dismissed untapped item is unseen — so the home
  // chips rank one extra slot and filter dismissed ids out of the
  // rendered set (the display rule ChatLayout implements).
  const items = Array.from({ length: 7 }, (_, i) => ({
    id: `template-${i}`,
    text: `Template ${i} gardening`,
  }));
  const dismissedIds = ["template-3"];
  const dismissedSet = new Set(dismissedIds);
  const shown = freshRank({
    items,
    labels: ["gardening"],
    taps: {},
    dismissedIds,
    limit: 6 + dismissedIds.length,
    seed: 42,
    now: NOW,
  })
    .filter((item) => !dismissedSet.has(item.id))
    .slice(0, 6);
  assert.equal(shown.length, 6);
  assert.ok(!shown.some((item) => item.id === "template-3"));
  // The penalty still orders the dismissed item below the general
  // set in the fresh score, so it sinks rather than merely hiding.
  const dismissedScore = freshScore(
    { id: "template-3", text: "Template 3 gardening" },
    ["gardening"],
    {},
    { dismissedIds, now: NOW }
  );
  const plainScore = freshScore(
    { id: "template-0", text: "Template 0 gardening" },
    ["gardening"],
    {},
    { dismissedIds, now: NOW }
  );
  assert.ok(dismissedScore < plainScore);
  assert.ok(dismissedScore < 0);
});

test("clear wipes taps, topics, shown-memory AND dismissed ids", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    recordTemplateTap("cold-email", NOW);
    recordTopicHits(["cricket"], NOW);
    recordShownIds(["cold-email", "explain-code"], NOW);
    recordDismissed("cold-email", NOW);
    const before = readSignalStore();
    assert.equal(before.templateTaps["cold-email"].count, 1);
    assert.equal(before.topicHits["cricket"].count, 1);
    assert.deepEqual(before.lastShownIds, [
      "cold-email",
      "explain-code",
    ]);
    assert.equal(isDismissed(before, "cold-email"), true);

    const cleared = clearSignalStore();
    assert.deepEqual(cleared, readSignalStore());
    assert.deepEqual(cleared.templateTaps, {});
    assert.deepEqual(cleared.topicHits, {});
    assert.deepEqual(cleared.lastShownIds, []);
    assert.equal(cleared.lastShownAt, 0);
    assert.deepEqual(cleared.dismissedIds, {});
    // The persisted bytes are the empty store, not a deleted key —
    // a later read finds the empty store either way.
    assert.ok(storage.raw()?.includes('"dismissedIds":{}'));
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

test("stored JSON from before P2 (no dismissedIds) still reads", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    storage.writeRawJson(
      JSON.stringify({
        templateTaps: { "cold-email": { count: 2, lastAt: NOW } },
        topicHits: { cricket: { count: 1, lastAt: NOW } },
        lastShownIds: ["cold-email"],
        lastShownAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      })
    );
    const store = readSignalStore();
    assert.equal(store.templateTaps["cold-email"].count, 2);
    assert.deepEqual(store.dismissedIds, {});
    assert.equal(isDismissed(store, "cold-email"), false);
    // Dismissing into the migrated store works.
    const after = recordDismissed("cold-email", NOW);
    assert.equal(isDismissed(after, "cold-email"), true);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});

// P1-5 — the seed race: on a slow first load the user can dismiss a
// chip before the async profile effect resolves and seeds the
// profile counts. Seeding must only fill the counts keys — the
// dismissal (and rotation memory) recorded meanwhile must survive,
// or the dismissed chip resurfaces.
test("seeding profile counts never wipes a just-recorded dismissal (P1-5)", () => {
  const storage = installStorageStub();
  bindUser();
  try {
    recordDismissed("dynamic:gardening", NOW);
    recordShownIds(["dynamic:gardening", "dynamic:cricket"], NOW);
    const seeded = seedSignalCounts({
      templateTaps: { "cold-email": { count: 3, lastAt: NOW } },
      topicHits: { gardening: { count: 2, lastAt: NOW } },
    });
    assert.equal(seeded, true);
    const store = readSignalStore();
    // The dismissal survives the seed — the chip must not resurface.
    assert.equal(isDismissed(store, "dynamic:gardening"), true);
    assert.deepEqual(dismissedIdList(store), ["dynamic:gardening"]);
    // Rotation memory survives too.
    assert.deepEqual(store.lastShownIds, [
      "dynamic:gardening",
      "dynamic:cricket",
    ]);
    // …and the seeded counts still land.
    assert.equal(store.templateTaps["cold-email"].count, 3);
    assert.equal(store.topicHits["gardening"].count, 2);
  } finally {
    unbindUser();
    storage.uninstall();
  }
});
