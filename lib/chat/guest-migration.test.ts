import test from "node:test";
import assert from "node:assert/strict";

import {
  NUDGE_DISMISSED_KEY,
  STORAGE_INDEX_KEY,
  STORAGE_LEGACY_KEY,
  clearGuestKeys,
  conversationMessagesKey,
  parseIndex,
  parseLegacyBlob,
  readConversationMessages,
  readGuestConversations,
  selectMissingConversations,
  type GuestStorage,
} from "./guest-migration.ts";
import type { ChatConversation } from "./chat-state.ts";
import { toMeta } from "./chat-state.ts";

/** Minimal in-memory Storage stand-in. */
const createMemoryStorage = (): {
  store: Map<string, string>;
  storage: GuestStorage;
} => {
  const store = new Map<string, string>();
  return {
    store,
    storage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  };
};

const legacyBlob = (conversations: ChatConversation[]) =>
  JSON.stringify({
    activeConversationId: conversations[0]?.id ?? null,
    conversations,
  });

const twoConversations = (): ChatConversation[] => [
  {
    id: "a",
    title: "First",
    preview: "hello",
    updatedAt: "2026-11-22T10:00:00.000Z",
    createdAt: "2026-11-22T09:00:00.000Z",
    pinned: false,
    messages: [
      {
        id: "m1",
        role: "user",
        content: "hello",
        createdAt: "2026-11-22T09:00:00.000Z",
      },
      {
        id: "m2",
        role: "assistant",
        content: "hi there",
        createdAt: "2026-11-22T09:00:30.000Z",
      },
    ],
  },
  {
    id: "b",
    title: "Second",
    preview: "bye",
    updatedAt: "2026-11-22T08:00:00.000Z",
    createdAt: "2026-11-22T07:00:00.000Z",
    pinned: true,
    messages: [
      {
        id: "m3",
        role: "user",
        content: "bye",
        createdAt: "2026-11-22T07:00:00.000Z",
      },
    ],
  },
];

test("readGuestConversations reads the index + per-conversation keys", () => {
  const { storage } = createMemoryStorage();
  const conversations = twoConversations();
  storage.setItem(
    STORAGE_INDEX_KEY,
    JSON.stringify({
      activeConversationId: "a",
      conversations: conversations.map((conversation) =>
        toMeta(conversation)
      ),
    })
  );
  for (const conversation of conversations) {
    storage.setItem(
      conversationMessagesKey(conversation.id),
      JSON.stringify(conversation.messages)
    );
  }

  const read = readGuestConversations(storage);
  assert.equal(read.length, 2);
  assert.equal(read[0].id, "a");
  assert.deepEqual(read[0].messages, conversations[0].messages);
  assert.deepEqual(read[1].messages, conversations[1].messages);
});

test("readGuestConversations falls back to the legacy blob", () => {
  const { storage } = createMemoryStorage();
  const conversations = twoConversations();
  storage.setItem(STORAGE_LEGACY_KEY, legacyBlob(conversations));

  const read = readGuestConversations(storage);
  assert.equal(read.length, 2);
  assert.equal(read[0].id, "a");
  assert.deepEqual(read[0].messages, conversations[0].messages);
});

test("readGuestConversations returns [] for corrupt or empty storage", () => {
  const { storage } = createMemoryStorage();
  assert.deepEqual(readGuestConversations(storage), []);
  storage.setItem(STORAGE_INDEX_KEY, "{not json");
  storage.setItem(STORAGE_LEGACY_KEY, "{not json either");
  assert.deepEqual(readGuestConversations(storage), []);
  assert.deepEqual(readGuestConversations(null), []);
  assert.deepEqual(parseLegacyBlob("{nope"), {
    activeConversationId: null,
    conversations: [],
  });
  assert.equal(parseIndex("{nope"), null);
});

test("readConversationMessages returns null when the key is absent", () => {
  const { storage } = createMemoryStorage();
  assert.equal(readConversationMessages(storage, "missing"), null);
});

test("selectMissingConversations merges by id — cloud copies never duplicate", () => {
  const local = twoConversations();
  // Cloud already has "a": only "b" is missing.
  const missing = selectMissingConversations(local, new Set(["a"]));
  assert.deepEqual(
    missing.map((c) => c.id),
    ["b"]
  );
  // Cloud has both: nothing to import.
  assert.deepEqual(
    selectMissingConversations(local, new Set(["a", "b"])),
    []
  );
  // Cloud is empty: everything imports.
  assert.deepEqual(
    selectMissingConversations(local, new Set()).map((c) => c.id),
    ["a", "b"]
  );
});

test("clearGuestKeys deletes every old guest key family", () => {
  const { store, storage } = createMemoryStorage();
  const conversations = twoConversations();
  storage.setItem(STORAGE_LEGACY_KEY, legacyBlob(conversations));
  storage.setItem(STORAGE_INDEX_KEY, "{}");
  storage.setItem(conversationMessagesKey("a"), "[]");
  storage.setItem(conversationMessagesKey("b"), "[]");
  storage.setItem(NUDGE_DISMISSED_KEY, "1");

  clearGuestKeys(storage, ["a", "b"]);

  assert.equal(store.has(STORAGE_LEGACY_KEY), false);
  assert.equal(store.has(STORAGE_INDEX_KEY), false);
  assert.equal(store.has(NUDGE_DISMISSED_KEY), false);
  assert.equal(store.has(conversationMessagesKey("a")), false);
  assert.equal(store.has(conversationMessagesKey("b")), false);
  // Clearing twice, or with no storage, never throws.
  clearGuestKeys(storage, ["a", "b"]);
  clearGuestKeys(null, ["a"]);
});
