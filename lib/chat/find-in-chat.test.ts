import test from "node:test";
import assert from "node:assert/strict";

import {
  findMatches,
  flattenMatches,
  nextMatchIndex,
  prevMatchIndex,
  totalMatches,
} from "./find-in-chat.ts";

const MESSAGES = [
  { id: "a", content: "Hello world, hello again" },
  { id: "b", content: "nothing here" },
  { id: "c", content: "Say HELLO to the world" },
];

test("find-in-chat: counts per message, in order", () => {
  const matches = findMatches(MESSAGES, "hello");
  assert.deepEqual(matches, [
    { messageId: "a", messageIndex: 0, count: 2 },
    { messageId: "c", messageIndex: 2, count: 1 },
  ]);
  assert.equal(totalMatches(matches), 3);
});

test("find-in-chat: matching is case-insensitive", () => {
  assert.equal(findMatches(MESSAGES, "HELLO").length, 2);
  assert.equal(findMatches(MESSAGES, "Hello").length, 2);
});

test("find-in-chat: empty or blank query matches nothing", () => {
  assert.deepEqual(findMatches(MESSAGES, ""), []);
  assert.deepEqual(findMatches(MESSAGES, "   "), []);
});

test("find-in-chat: no match returns an empty list", () => {
  assert.deepEqual(findMatches(MESSAGES, "zzz"), []);
  assert.equal(totalMatches(findMatches(MESSAGES, "zzz")), 0);
});

test("find-in-chat: flatten keeps message order and per-message order", () => {
  const flat = flattenMatches(findMatches(MESSAGES, "hello"));
  assert.deepEqual(flat, [
    { messageIndex: 0, matchIndexInMessage: 0 },
    { messageIndex: 0, matchIndexInMessage: 1 },
    { messageIndex: 2, matchIndexInMessage: 0 },
  ]);
});

test("find-in-chat: next/prev wrap around", () => {
  assert.equal(nextMatchIndex(2, 3), 0);
  assert.equal(nextMatchIndex(0, 3), 1);
  assert.equal(prevMatchIndex(0, 3), 2);
  assert.equal(prevMatchIndex(1, 3), 0);
});

test("find-in-chat: navigation with no matches is -1", () => {
  assert.equal(nextMatchIndex(0, 0), -1);
  assert.equal(prevMatchIndex(0, 0), -1);
});
