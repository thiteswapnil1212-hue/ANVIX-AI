import test from "node:test";
import assert from "node:assert/strict";

import {
  createTimestamp,
  normalizeConversation,
  normalizeMessage,
  sortConversations,
  toMeta,
  type ChatConversation,
} from "./chat-state.ts";

test("sortConversations orders newest first without mutating", () => {
  const list = [
    { id: "a", updatedAt: "2026-11-22T08:00:00.000Z" },
    { id: "b", updatedAt: "2026-11-22T10:00:00.000Z" },
  ];
  const sorted = sortConversations(list);
  assert.deepEqual(
    sorted.map((c) => c.id),
    ["b", "a"]
  );
  assert.equal(list[0].id, "a");
});

test("toMeta keeps metadata only, never messages", () => {
  const conversation: ChatConversation = {
    id: "a",
    title: "First",
    preview: "hello",
    updatedAt: "2026-11-22T10:00:00.000Z",
    createdAt: "2026-11-22T09:00:00.000Z",
    pinned: true,
    folder: "work",
    tags: ["dsa"],
    messages: [
      { id: "m1", role: "user", content: "hello" },
    ],
  };
  const meta = toMeta(conversation);
  assert.equal("messages" in meta, false);
  assert.equal(meta.folder, "work");
  assert.deepEqual(meta.tags, ["dsa"]);
});

test("normalizeConversation fills defaults and drops bad messages", () => {
  const conversation = normalizeConversation({
    id: "a",
    messages: [
      { id: "m1", role: "user", content: "hello" },
      { id: "m2", role: "system", content: "not a role" },
      { role: "user", content: "no id" },
    ],
  });
  assert.ok(conversation);
  assert.equal(conversation.title, "New chat");
  assert.equal(conversation.messages.length, 1);
  assert.equal(conversation.messages[0].content, "hello");
  assert.equal(conversation.preview, "hello");
});

test("normalizeConversation returns null without an id", () => {
  assert.equal(normalizeConversation({ title: "No id" }), null);
  assert.equal(normalizeConversation(null), null);
  assert.equal(normalizeConversation("nope"), null);
});

test("normalizeMessage rewrites a blob image URL to its source URL", () => {
  const message = normalizeMessage(
    {
      id: "m1",
      role: "assistant",
      content: "",
      generatedImage: {
        url: "blob:https://example.com/123",
        sourceUrl: "https://example.com/img.png",
      },
    },
    "2026-11-22T09:00:00.000Z"
  );
  assert.ok(message);
  assert.equal(message.generatedImage?.url, "https://example.com/img.png");
  assert.equal(message.createdAt, "2026-11-22T09:00:00.000Z");
});

test("createTimestamp returns an ISO string", () => {
  const stamp = createTimestamp();
  assert.equal(new Date(stamp).toISOString(), stamp);
});

test("normalizeMessage keeps a well-formed variant list and index", () => {
  const message = normalizeMessage(
    {
      id: "m1",
      role: "assistant",
      content: "second",
      variants: ["first", "second"],
      activeVariantIndex: 1,
    },
    "2026-11-22T09:00:00.000Z"
  );
  assert.ok(message);
  assert.deepEqual(message.variants, ["first", "second"]);
  assert.equal(message.activeVariantIndex, 1);
});

test("normalizeMessage drops a malformed variant list and a bad index", () => {
  const badList = normalizeMessage(
    {
      id: "m1",
      role: "assistant",
      content: "only",
      variants: "not-an-array",
      activeVariantIndex: 0,
    },
    "2026-11-22T09:00:00.000Z"
  );
  assert.ok(badList);
  assert.equal(badList.variants, undefined);
  assert.equal(badList.activeVariantIndex, undefined);

  const badIndex = normalizeMessage(
    {
      id: "m1",
      role: "assistant",
      content: "second",
      variants: ["first", "second"],
      activeVariantIndex: 5,
    },
    "2026-11-22T09:00:00.000Z"
  );
  assert.ok(badIndex);
  assert.deepEqual(badIndex.variants, ["first", "second"]);
  assert.equal(badIndex.activeVariantIndex, undefined);
});

test("normalizeMessage keeps pinned true and drops anything else", () => {
  const pinned = normalizeMessage(
    { id: "m1", role: "user", content: "hi", pinned: true },
    "2026-11-22T09:00:00.000Z"
  );
  assert.ok(pinned);
  assert.equal(pinned.pinned, true);

  for (const value of [false, "yes", 1, undefined]) {
    const message = normalizeMessage(
      { id: "m1", role: "user", content: "hi", pinned: value },
      "2026-11-22T09:00:00.000Z"
    );
    assert.ok(message);
    assert.equal(message.pinned, undefined);
  }
});


test("normalizeMessage drops unknown/malformed stored fields without throwing (L4)", () => {
  const message = normalizeMessage(
    {
      id: "m1",
      role: "assistant",
      content: "hi",
      followUps: "not-an-array",
      toolSteps: [{ id: 1, label: "x", state: "done" }, { id: "a", label: "Read", state: "done" }],
      groundingDegraded: "yes",
      generatedImage: { url: 42 },
      evil: "drop me",
    },
    "2026-11-22T09:00:00.000Z"
  );
  assert.ok(message);
  assert.equal(message.followUps, undefined);
  assert.deepEqual(message.toolSteps, [{ id: "a", label: "Read", state: "done" }]);
  assert.equal(message.groundingDegraded, undefined);
  assert.equal(message.generatedImage, undefined);
  assert.equal("evil" in message, false);
});
