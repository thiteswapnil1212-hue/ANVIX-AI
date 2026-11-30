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
