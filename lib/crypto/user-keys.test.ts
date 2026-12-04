import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  decryptUserKey,
  encryptUserKey,
  isKeyEncryptionConfigured,
} from "./user-keys.ts";
import { decryptApiKey, encryptApiKey } from "../byok/crypto.ts";

const TEST_KEY = Buffer.alloc(32, 7).toString("base64");

test("encrypt/decrypt round-trips a key", async () => {
  process.env.BYOK_ENCRYPTION_KEY = TEST_KEY;

  const blob = await encryptUserKey("sk-or-v1-test-key-123");
  assert.equal(typeof blob, "string");
  assert.ok(blob.length > 0);
  // The blob must not contain the plaintext.
  assert.ok(!blob.includes("sk-or-v1"));
  assert.equal(await decryptUserKey(blob), "sk-or-v1-test-key-123");
});

test("each encryption uses a fresh IV (different blobs)", async () => {
  process.env.BYOK_ENCRYPTION_KEY = TEST_KEY;

  const a = await encryptUserKey("same-key");
  const b = await encryptUserKey("same-key");
  assert.notEqual(a, b);
  assert.equal(await decryptUserKey(a), "same-key");
  assert.equal(await decryptUserKey(b), "same-key");
});

test("decrypt returns null for garbage or a wrong key", async () => {
  process.env.BYOK_ENCRYPTION_KEY = TEST_KEY;

  assert.equal(await decryptUserKey("not-a-blob"), null);
  assert.equal(await decryptUserKey(""), null);

  const blob = await encryptUserKey("secret");
  process.env.BYOK_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString(
    "base64"
  );
  assert.equal(await decryptUserKey(blob), null);
});

test("isKeyEncryptionConfigured reflects the env var", () => {
  delete process.env.BYOK_ENCRYPTION_KEY;
  assert.equal(isKeyEncryptionConfigured(), false);

  process.env.BYOK_ENCRYPTION_KEY = TEST_KEY;
  assert.equal(isKeyEncryptionConfigured(), true);

  process.env.BYOK_ENCRYPTION_KEY = "too-short";
  assert.equal(isKeyEncryptionConfigured(), false);

  delete process.env.BYOK_ENCRYPTION_KEY;
});

test("the two AES-256-GCM formats cannot decrypt each other (P2-20)", async () => {
  // Same env var, same plaintext — but the envelope layout (tag
  // position) AND the key derivation (raw 32 bytes here vs SHA-256
  // of the secret string in lib/byok/crypto.ts) both differ, so a
  // blob from one module is garbage to the other. Each module still
  // round-trips its own blobs (pinned above / in byok/crypto.test.ts).
  // Any future merge must keep this test green by migrating stored
  // blobs — it must never be "fixed" by deleting it.
  process.env.BYOK_ENCRYPTION_KEY = TEST_KEY;

  const byokBlob = encryptApiKey("sk-test-key-123", TEST_KEY);
  assert.equal(await decryptUserKey(byokBlob), null);

  const userKeysBlob = await encryptUserKey("sk-test-key-123");
  assert.equal(decryptApiKey(userKeysBlob, TEST_KEY), null);

  delete process.env.BYOK_ENCRYPTION_KEY;
});

test("the header no longer claims the two formats decrypt each other (P2-20)", () => {
  const source = readFileSync(new URL("./user-keys.ts", import.meta.url), "utf8");
  // The comment wraps across lines; strip the `*` line markers and
  // flatten whitespace for the presence pins (the absence pin runs
  // on the raw source).
  const flat = source
    .replace(/^\s*\*\s?/gm, "")
    .replace(/\s+/g, " ");
  assert.ok(
    flat.includes("NOT cross-compatible with `lib/byok/crypto.ts`"),
    "header must state the formats are not cross-compatible"
  );
  assert.ok(
    flat.includes("can NEVER be decrypted by the other"),
    "header must state a blob from one lane never decrypts in the other"
  );
  assert.ok(
    !source.includes("decrypts in the other"),
    "the old false cross-decrypt claim must be gone"
  );
});
