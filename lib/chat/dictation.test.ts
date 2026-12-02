import test from "node:test";
import assert from "node:assert/strict";

import { appendDictation, mapSpeechError } from "./dictation.ts";

test("dictation: append joins with one space", () => {
  assert.equal(appendDictation("hello", "world"), "hello world");
  assert.equal(appendDictation("hello ", "world"), "hello world");
  assert.equal(appendDictation("hello\n", "world"), "hello\nworld");
});

test("dictation: empty sides pass through without stray spaces", () => {
  assert.equal(appendDictation("", "hello"), "hello");
  assert.equal(appendDictation("hello", ""), "hello");
  assert.equal(appendDictation("hello", "   "), "hello");
  assert.equal(appendDictation("", ""), "");
});

test("dictation: transcript whitespace is trimmed", () => {
  assert.equal(appendDictation("hello", "  world  "), "hello world");
});

test("dictation: mic denial gets a mic-specific message", () => {
  assert.equal(
    mapSpeechError("not-allowed"),
    "Microphone access denied — allow the mic and try again."
  );
  assert.equal(
    mapSpeechError("service-not-allowed"),
    "Microphone access denied — allow the mic and try again."
  );
});

test("dictation: no microphone found gets its own message", () => {
  assert.equal(
    mapSpeechError("audio-capture"),
    "No microphone found — check your microphone and try again."
  );
});

test("dictation: silence and abort are silent, not errors", () => {
  assert.equal(mapSpeechError("no-speech"), null);
  assert.equal(mapSpeechError("aborted"), null);
});

test("dictation: unknown codes get a generic line", () => {
  assert.equal(mapSpeechError("weird-code"), "Dictation did not work — try again.");
});
