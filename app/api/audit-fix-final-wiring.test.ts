import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Final wiring lane (audit 2026-12-31) pins: the remaining
 * Integration Lane 2 requests that live in app/components.
 * Behaviour tests for the lib helpers themselves are in lib/**;
 * these pin that each route/component actually calls them with
 * the verified user id, so a future refactor cannot silently
 * unwire them (several lib paths fail closed without the id).
 */

function read(rel: string): string {
  return readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
}

test("Google callback saves service-role; complete uses the lib helper", () => {
  const callback = read("app/api/integrations/google/callback/route.ts");
  assert.ok(
    callback.includes(
      "saveGoogleConnection(service, userId, tokens, {\n      serviceRole: true,\n    })"
    ),
    "service-role client must pass serviceRole:true (RPC binds auth.uid())"
  );
  const complete = read("app/api/integrations/google/complete/route.ts");
  assert.ok(
    complete.includes(
      "saveGoogleConnection(caller.client, caller.userId, {"
    ),
    "complete must save through the dual-path lib helper"
  );
  assert.ok(
    !complete.includes('.from("google_connections")'),
    "no direct google_connections upsert left (breaks post-0040)"
  );
  // The setup cookie holds ciphertext and the helper encrypts its
  // input — decrypting first is what prevents double-encryption.
  assert.ok(complete.includes("decryptToken(payload.encryptedRefreshToken)"));
});

test("Sandbox manager calls carry the verified owner id", () => {
  const sandbox = read("app/api/sandbox/route.ts");
  assert.ok(sandbox.includes("validation.project,\n          authed.userId"));
  for (const action of ["getStatus", "stop", "destroy"]) {
    assert.ok(
      sandbox.includes(`sandboxManager.${action}(id, authed.userId)`),
      `${action} must pass authed.userId`
    );
  }
});

test("ChatLayout extraction goes through the lib client helper", () => {
  const layout = read("components/chat/ChatLayout.tsx");
  assert.ok(layout.includes("requestMemoryExtraction({"));
  assert.ok(layout.includes("extractMemoriesOnClose({"));
  assert.ok(
    layout.includes("lastExtractedTurnCountRef"),
    "extract-on-close needs the last extracted turn count tracked"
  );
  assert.ok(
    !layout.includes('fetch("/api/memory/extract"'),
    "inline extract fetch must be gone"
  );
  assert.ok(!layout.includes("extractedTurnsRef"));
});

test("RAG + personalisation inference receive the verified user id", () => {
  const chat = read("app/api/chat/route.ts");
  const ragAt = chat.indexOf("retrieveRagContext(authed.client, {");
  assert.ok(ragAt !== -1);
  assert.ok(
    chat.slice(ragAt, ragAt + 300).includes("userId: authed.userId"),
    "RAG fails closed without userId"
  );
  const infer = read("app/api/personalisation/infer/route.ts");
  const inferAt = infer.indexOf("runPersonalisationInference({");
  assert.ok(inferAt !== -1);
  assert.ok(
    infer.slice(inferAt, inferAt + 300).includes("userId,"),
    "inference fails closed without userId"
  );
});
