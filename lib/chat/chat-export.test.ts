import test from "node:test";
import assert from "node:assert/strict";

import {
  allChatsExportFilename,
  buildAllChatsZip,
  chatExportFilename,
  conversationToMarkdown,
  conversationToText,
  conversationsToJson,
  formatExportTimestamp,
  slugifyChatTitle,
  type ExportedConversation,
} from "./chat-export.ts";
import type { ChatConversation } from "./chat-state.ts";

const conversation: ChatConversation = {
  id: "c1",
  title: "My Chat: Ideas & Plans!",
  preview: "hello",
  updatedAt: "2026-12-01T10:00:00.000Z",
  createdAt: "2026-12-01T09:00:00.000Z",
  pinned: false,
  folder: null,
  tags: [],
  messages: [
    {
      id: "m1",
      role: "user",
      content: "Hello #world",
      createdAt: "2026-12-01T09:00:00.000Z",
      pinned: true,
    },
    {
      id: "m2",
      role: "assistant",
      content: "Hi there.\n\n```js\nconst x = 1;\n```",
      createdAt: "2026-12-01T09:01:00.000Z",
      variants: ["First answer.", "Hi there.\n\n```js\nconst x = 1;\n```"],
      activeVariantIndex: 1,
    },
  ],
};

test("conversationToMarkdown keeps roles, times and content verbatim", () => {
  const md = conversationToMarkdown(conversation);
  assert.ok(md.startsWith("# My Chat: Ideas & Plans!"));
  assert.ok(md.includes("## You — "));
  assert.ok(md.includes("## ANVIX AI — "));
  // Content is verbatim — a '#' inside user text is not escaped.
  assert.ok(md.includes("Hello #world"));
  assert.ok(md.includes("```js\nconst x = 1;\n```"));
  // Pinned marker exactly once — on the pinned user message only.
  assert.equal(md.split("[Pinned]").length - 1, 1);
  // The non-active variant is listed as an alternate; the active one
  // is the message body, not repeated as an alternate.
  assert.ok(md.includes("Alternate answers (this session):"));
  assert.ok(md.includes("### Alternate answer 1"));
  assert.ok(md.includes("First answer."));
});

test("conversationToMarkdown renders an empty chat honestly", () => {
  const md = conversationToMarkdown({ ...conversation, messages: [] });
  assert.ok(md.includes("(No messages yet.)"));
});

test("conversationToText uses plain lines with the pinned prefix", () => {
  const text = conversationToText(conversation);
  assert.ok(text.includes("You ["));
  assert.ok(text.includes("[Pinned]:"));
  assert.ok(text.includes("ANVIX AI ["));
  assert.ok(text.includes("Alternate answer 1:"));
});

test("conversationsToJson exports only stored fields — no invented metadata", () => {
  const json = conversationsToJson([conversation]);
  const parsed = JSON.parse(json) as {
    app: string;
    version: number;
    conversations: ExportedConversation[];
  };
  assert.equal(parsed.app, "ANVIX");
  assert.equal(parsed.version, 1);
  assert.equal(parsed.conversations.length, 1);
  const exported = parsed.conversations[0];
  assert.deepEqual(Object.keys(exported).sort(), [
    "createdAt",
    "folder",
    "id",
    "messages",
    "tags",
    "title",
    "updatedAt",
  ]);
  assert.equal(exported.messages[0].pinned, true);
  assert.equal(exported.messages[1].pinned, false);
  // No model / token / variant data leaks into the export.
  assert.ok(!json.includes("model"));
  assert.ok(!json.includes("tokens"));
  assert.ok(!json.includes("variants"));
});

test("filenames slug titles and fall back to chat", () => {
  assert.equal(
    chatExportFilename("My Chat: Ideas & Plans!", "md", new Date("2026-12-01T00:00:00.000Z")),
    "anvix-chat-my-chat-ideas-plans-2026-12-01.md"
  );
  assert.equal(slugifyChatTitle("!!!"), "chat");
  assert.equal(
    allChatsExportFilename(new Date("2026-12-01T00:00:00.000Z")),
    "anvix-chats-2026-12-01.zip"
  );
});

test("formatExportTimestamp never throws on bad input", () => {
  assert.equal(formatExportTimestamp(undefined), "Unknown time");
  assert.equal(formatExportTimestamp("not-a-date"), "Unknown time");
});

test("buildAllChatsZip holds one md per chat plus anvix-chats.json", () => {
  const zip = buildAllChatsZip([conversation]);
  const text = new TextDecoder().decode(zip);
  // ZIP local-file magic + end-of-central-directory magic.
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.ok(text.includes("my-chat-ideas-plans.md"));
  assert.ok(text.includes("anvix-chats.json"));
  // The JSON entry content rides inside the archive.
  assert.ok(text.includes('"app": "ANVIX"'));
});

test("buildAllChatsZip with no chats still yields a valid zip", () => {
  const zip = buildAllChatsZip([]);
  const text = new TextDecoder().decode(zip);
  assert.equal(zip[0], 0x50);
  assert.ok(text.includes("anvix-chats.json"));
  assert.ok(text.includes('"conversations": []'));
});
