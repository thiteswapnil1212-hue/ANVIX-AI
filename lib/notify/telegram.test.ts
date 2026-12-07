import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  TELEGRAM_MAX_MESSAGE_LENGTH,
  chunkTelegramMessage,
  generateLinkCode,
  parseTelegramStartCode,
} from "./telegram.ts";

test("generateLinkCode returns 8 unambiguous characters", () => {
  const code = generateLinkCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  // Deterministic source: cycles through the alphabet start.
  const deterministic = generateLinkCode(() => 0);
  assert.equal(deterministic, "AAAAAAAA");
});

test("chunkTelegramMessage keeps short messages whole", () => {
  assert.deepEqual(chunkTelegramMessage("hello"), ["hello"]);
  assert.deepEqual(
    chunkTelegramMessage("x".repeat(TELEGRAM_MAX_MESSAGE_LENGTH)),
    ["x".repeat(TELEGRAM_MAX_MESSAGE_LENGTH)]
  );
});

test("chunkTelegramMessage splits on newlines under the limit", () => {
  const line = "line of text";
  const text = Array.from({ length: 600 }, () => line).join("\n");
  const chunks = chunkTelegramMessage(text);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
  }
  assert.equal(chunks.join("\n"), text);
});

test("chunkTelegramMessage hard-splits a single over-long word", () => {
  const text = "a".repeat(TELEGRAM_MAX_MESSAGE_LENGTH + 10);
  const chunks = chunkTelegramMessage(text);
  assert.equal(chunks.length, 2);
  assert.equal(chunks.join(""), text);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
  }
});

test("parseTelegramStartCode accepts /start CODE and bot-mention form", () => {
  assert.equal(parseTelegramStartCode("/start AB12CD34"), "AB12CD34");
  assert.equal(
    parseTelegramStartCode("/start@AnvixBot ab12cd34"),
    "AB12CD34"
  );
  assert.equal(parseTelegramStartCode("/start"), null);
  assert.equal(parseTelegramStartCode("/start short"), null);
  assert.equal(parseTelegramStartCode("/unlink"), null);
  assert.equal(parseTelegramStartCode(null), null);
  assert.equal(parseTelegramStartCode("/start AB12CD34 extra"), null);
});

// B-P2-4: link codes used to come from Math.random, whose stream is
// weaker than the alphabet size suggests. The default source is now
// crypto.getRandomValues (with rejection sampling, no modulo bias);
// a deterministic source is still injectable for tests.
test("generateLinkCode defaults to crypto.getRandomValues, never Math.random", () => {
  const source = readFileSync(new URL("./telegram.ts", import.meta.url), "utf8");
  // Strip comments first: the doc comments name Math.random as
  // the thing that must NOT be used, so check the code only.
  const codeOnly = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.ok(
    codeOnly.includes("crypto.getRandomValues"),
    "the default random source must be crypto.getRandomValues"
  );
  assert.ok(
    !codeOnly.includes("Math.random"),
    "Math.random must not appear in the Telegram helper code"
  );
});

test("generateLinkCode without an injector varies between calls", () => {
  const codes = new Set(Array.from({ length: 20 }, () => generateLinkCode()));
  for (const code of codes) {
    assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  }
  assert.ok(
    codes.size > 1,
    "20 default-generated codes must not all be identical"
  );
});
