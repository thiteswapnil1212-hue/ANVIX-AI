import test from "node:test";
import assert from "node:assert/strict";

import {
  decryptApiKey,
  encryptApiKey,
  getByokEncryptionSecret,
  isByokEncryptionConfigured,
  keyLast4,
} from "./crypto.ts";

const SECRET = "test-secret-that-is-long-enough-0123456789";
const OTHER_SECRET = "a-different-long-enough-secret-9876543210";
const KEY = "AIzaSyTestKeyForUnitTestsOnly1234567890";

test("encryption round-trips the key and never returns the plaintext", () => {
  const encrypted = encryptApiKey(KEY, SECRET);
  assert.notEqual(encrypted, KEY);
  assert.equal(decryptApiKey(encrypted, SECRET), KEY);
});

test("two encryptions of the same key differ (random IV)", () => {
  assert.notEqual(encryptApiKey(KEY, SECRET), encryptApiKey(KEY, SECRET));
});

test("decrypt fails with the wrong secret, a flipped bit, or garbage", () => {
  const encrypted = encryptApiKey(KEY, SECRET);
  assert.equal(decryptApiKey(encrypted, OTHER_SECRET), null);

  assert.ok(encrypted.startsWith("v2."), "new writes are v2/AAD");
  const bytes = Buffer.from(encrypted.slice(3), "base64");
  bytes[bytes.length - 1] = bytes[bytes.length - 1] as number ^ 0x01;
  assert.equal(decryptApiKey("v2." + bytes.toString("base64"), SECRET), null);

  assert.equal(decryptApiKey("not-base64!!!", SECRET), null);
  assert.equal(decryptApiKey("", SECRET), null);
  assert.equal(decryptApiKey(encrypted, "short"), null);
});

test("encrypt refuses an empty key or an unconfigured secret", () => {
  assert.throws(() => encryptApiKey("", SECRET), /empty/);
  assert.throws(() => encryptApiKey("   ", SECRET), /empty/);
  assert.throws(() => encryptApiKey(KEY, ""), /not configured/);
  assert.throws(() => encryptApiKey(KEY, "short"), /not configured/);
});

test("configuration check needs a secret of at least 16 chars", () => {
  assert.equal(isByokEncryptionConfigured(undefined), false);
  assert.equal(isByokEncryptionConfigured(""), false);
  assert.equal(isByokEncryptionConfigured("short-secret"), false);
  assert.equal(isByokEncryptionConfigured("1234567890123456"), true);
  assert.equal(getByokEncryptionSecret({}), null);
  assert.equal(
    getByokEncryptionSecret({ BYOK_ENCRYPTION_KEY: SECRET }),
    SECRET
  );
  assert.equal(
    getByokEncryptionSecret({ BYOK_ENCRYPTION_KEY: "short" }),
    null
  );
});

test("keyLast4 shows only the tail for display", () => {
  assert.equal(keyLast4(KEY), "7890");
  assert.equal(keyLast4("ab"), ""); // never the whole key
});

test("legacy unprefixed envelopes still decrypt; AAD context binds v2", async () => {
  const { createCipheriv, createHash, randomBytes } = await import("node:crypto");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", createHash("sha256").update(SECRET).digest(), iv);
  const ct = Buffer.concat([cipher.update(KEY, "utf8"), cipher.final()]);
  const legacy = Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
  assert.equal(decryptApiKey(legacy, SECRET), KEY);
  const bound = encryptApiKey(KEY, SECRET, "user-1:gemini");
  assert.equal(decryptApiKey(bound, SECRET, "user-1:gemini"), KEY);
  assert.equal(decryptApiKey(bound, SECRET, "user-2:gemini"), null);
  assert.equal(decryptApiKey(bound, SECRET), null);
});
