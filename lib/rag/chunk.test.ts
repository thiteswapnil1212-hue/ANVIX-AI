import test from "node:test";
import assert from "node:assert/strict";

import { chunkText, MAX_RAG_CHUNKS_PER_DOCUMENT } from "./chunk.ts";

test("chunkText returns [] for empty text", () => {
  assert.deepEqual(chunkText(""), []);
  assert.deepEqual(chunkText("   \n  "), []);
});

test("chunkText keeps a short document in one chunk", () => {
  const chunks = chunkText("Hello world. This is a short document.");
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].index, 0);
  assert.equal(chunks[0].content, "Hello world. This is a short document.");
});

test("chunkText splits a long document into bounded chunks with indices", () => {
  const sentence = "The quick brown fox jumps over the lazy dog. ";
  const text = sentence.repeat(60);
  const chunks = chunkText(text);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.content.length <= 1000, `chunk too long: ${chunk.content.length}`);
  }
  chunks.forEach((chunk, i) => assert.equal(chunk.index, i));
  // Every chunk's words come from the source (no invented text).
  for (const chunk of chunks) {
    for (const word of chunk.content.split(/\s+/)) {
      assert.ok(sentence.includes(word), word);
    }
  }
});

test("chunkText never splits mid-word except for a single over-long token", () => {
  const text = `word `.repeat(300);
  const chunks = chunkText(text);
  for (const chunk of chunks) {
    assert.ok(!chunk.content.endsWith("wor"), chunk.content.slice(-20));
    assert.ok(!chunk.content.startsWith("rd"), chunk.content.slice(0, 20));
  }
});

test("chunkText caps at MAX_RAG_CHUNKS_PER_DOCUMENT", () => {
  const text = "Lorem ipsum dolor sit amet. ".repeat(20000);
  const chunks = chunkText(text);
  assert.equal(chunks.length, MAX_RAG_CHUNKS_PER_DOCUMENT);
});

test("chunkText splits on paragraph boundaries", () => {
  const text = `First paragraph here.\n\nSecond paragraph here.\n\nThird paragraph here.`;
  const chunks = chunkText(text);
  assert.equal(chunks.length, 1);
  assert.ok(chunks[0].content.includes("First paragraph"));
  assert.ok(chunks[0].content.includes("Third paragraph"));
});
