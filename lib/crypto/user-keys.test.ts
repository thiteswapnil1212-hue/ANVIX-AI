import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { decryptUserKey } from "./user-keys.ts";
import { encryptApiKey } from "../byok/crypto.ts";

const TEST_KEY = Buffer.alloc(32, 7).toString("base64");

/** Build a legacy-format blob the way the removed encrypt half did. */
async function legacyBlob(plaintext: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    Buffer.from(TEST_KEY, "base64"),
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  const combined = Buffer.concat([Buffer.from(iv), Buffer.from(ct)]);
  return combined.toString("base64url");
}

test("legacy blobs still decrypt (decrypt-only path)", async () => {
  process.env.BYOK_ENCRYPTION_KEY = TEST_KEY;
  assert.equal(await decryptUserKey(await legacyBlob("sk-or-1")), "sk-or-1");
  assert.equal(await decryptUserKey("not-a-blob"), null);
  assert.equal(await decryptUserKey(""), null);
  delete process.env.BYOK_ENCRYPTION_KEY;
});

test("encrypt half is removed: no producer for the dead format (audit C1)", () => {
  const source = readFileSync(new URL("./user-keys.ts", import.meta.url), "utf8");
  assert.ok(!source.includes("export async function encryptUserKey"));
  assert.ok(!source.includes("export function isKeyEncryptionConfigured"));
  assert.ok(source.includes("NOT cross-compatible"));
});

test("BYOK v2 blobs do not decrypt as legacy user-keys", async () => {
  process.env.BYOK_ENCRYPTION_KEY = TEST_KEY;
  assert.equal(await decryptUserKey(encryptApiKey("sk-1", TEST_KEY)), null);
  delete process.env.BYOK_ENCRYPTION_KEY;
});
