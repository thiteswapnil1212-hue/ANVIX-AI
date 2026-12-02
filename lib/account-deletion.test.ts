import test from "node:test";
import assert from "node:assert/strict";

import { isValidDeleteConfirmation } from "./account-deletion.ts";

test("account deletion: only the exact string DELETE confirms", () => {
  assert.equal(isValidDeleteConfirmation("DELETE"), true);
});

test("account deletion: near-misses are rejected", () => {
  assert.equal(isValidDeleteConfirmation("delete"), false);
  assert.equal(isValidDeleteConfirmation("Delete"), false);
  assert.equal(isValidDeleteConfirmation(" DELETE"), false);
  assert.equal(isValidDeleteConfirmation("DELETE "), false);
  assert.equal(isValidDeleteConfirmation("DELETE\n"), false);
  assert.equal(isValidDeleteConfirmation(""), false);
  assert.equal(isValidDeleteConfirmation(undefined), false);
  assert.equal(isValidDeleteConfirmation(null), false);
  assert.equal(isValidDeleteConfirmation(123), false);
  assert.equal(isValidDeleteConfirmation({}), false);
});
