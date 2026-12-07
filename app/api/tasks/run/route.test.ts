import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P1-6 (2026-12-07, audit: a failed scheduled task was silently
// skipped — the external scheduler discards this route's response,
// so only logging never reached the owner; and a failed in-app
// delivery left an orphan "Task:" conversation). No jsdom in this
// suite, so these tests pin the mechanisms the live check verifies.
const tasksRunRoute = readFileSync(
  new URL("./route.ts", import.meta.url),
  "utf8"
);

test("A-P1-6: a failed message insert deletes the orphan Task conversation", () => {
  const msgErrorAt = tasksRunRoute.indexOf("if (msgError) {");
  assert.ok(msgErrorAt !== -1, "deliverInApp must still handle msgError");
  const block = tasksRunRoute.slice(
    msgErrorAt,
    tasksRunRoute.indexOf("Could not save the result messages:")
  );
  assert.ok(
    block.includes('.from("conversations").delete()'),
    "the msgError branch must delete the just-inserted conversation row before throwing"
  );
});

test("A-P1-6: a failed run notifies the owner instead of only logging", () => {
  const catchAt = tasksRunRoute.indexOf("} catch (runError) {");
  assert.ok(catchAt !== -1, "the run loop must still catch per-task failures");
  const catchBlock = tasksRunRoute.slice(
    catchAt,
    tasksRunRoute.indexOf("results.push({ id: task.id, ok: false")
  );
  assert.ok(
    catchBlock.includes("await deliverFailureNotice(service, task, message);"),
    "the catch block must deliver a failure notice to the owner"
  );
});

test("A-P1-6: the failure notice falls back to in-app when its channel cannot deliver", () => {
  const fnAt = tasksRunRoute.indexOf(
    "async function deliverFailureNotice("
  );
  assert.ok(fnAt !== -1, "deliverFailureNotice must exist");
  const fnBody = tasksRunRoute.slice(fnAt);
  // The notice tries the task's own channel first (Telegram / push),
  // then falls back to an in-app conversation — the revoked-link case
  // must still reach the owner.
  assert.ok(
    fnBody.includes("sendTelegramToUser("),
    "the notice must try the Telegram channel for telegram tasks"
  );
  assert.ok(
    fnBody.includes("sendPushToUser("),
    "the notice must try the push channel for push tasks"
  );
  const fallbackAt = fnBody.indexOf(
    "// Fallback: the configured channel could not deliver"
  );
  assert.ok(fallbackAt !== -1, "the notice must have an in-app fallback");
  assert.ok(
    fnBody.slice(fallbackAt).includes("await deliverInApp(service, task, notice);"),
    "the fallback must deliver the notice in-app"
  );
  // The notice itself must never throw into the batch loop.
  assert.ok(
    fnBody.includes("failure notice also failed in-app"),
    "even the fallback failure must be caught and logged, never thrown"
  );
});
