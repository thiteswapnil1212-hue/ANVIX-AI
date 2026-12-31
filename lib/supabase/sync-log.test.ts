import test from "node:test";
import assert from "node:assert/strict";
import { buildSyncLogLine, hashSyncUserId } from "./sync-log.ts";

test("sync log line is structured, hashed, and carries no raw user id", () => {
  const line = buildSyncLogLine(
    "Unable to sync conversation.",
    { code: "42501", message: "permission denied" },
    "user-secret-id-123"
  );
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.scope, "cloud-sync");
  assert.equal(parsed.context, "Unable to sync conversation.");
  assert.equal(parsed.user, hashSyncUserId("user-secret-id-123"));
  assert.ok(!line.includes("user-secret-id-123"));
  assert.deepEqual(parsed.error, {
    code: "42501",
    message: "permission denied",
  });
});

test("hashSyncUserId is stable and anon without an id", () => {
  assert.equal(hashSyncUserId("a"), hashSyncUserId("a"));
  assert.notEqual(hashSyncUserId("a"), hashSyncUserId("b"));
  assert.equal(hashSyncUserId(null), "anon");
  assert.equal(hashSyncUserId(undefined), "anon");
});
