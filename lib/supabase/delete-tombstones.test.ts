import test from "node:test";
import assert from "node:assert/strict";

import {
  clearDeleteTombstone,
  pendingDeleteIds,
  recordDeleteTombstone,
} from "./delete-tombstones.ts";
import { isCompleteMessagePage } from "./cloud.ts";
import {
  dropMissingColumn,
  isMissingColumnError,
  missingColumnName,
} from "./cloud-mapping.ts";

function installStorage() {
  const map = new Map<string, string>();
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
    },
  };
  return map;
}

test("delete tombstones persist per user until cleared", () => {
  installStorage();
  recordDeleteTombstone("user-1", "conv-1", 1000);
  recordDeleteTombstone("user-1", "conv-2", 2000);
  assert.deepEqual([...pendingDeleteIds("user-1")].sort(), ["conv-1", "conv-2"]);
  assert.deepEqual([...pendingDeleteIds("user-2")], []);
  clearDeleteTombstone("user-1", "conv-1");
  assert.deepEqual([...pendingDeleteIds("user-1")], ["conv-2"]);
  delete (globalThis as Record<string, unknown>).window;
});

test("isCompleteMessagePage: exactly-limit is not complete", () => {
  assert.equal(isCompleteMessagePage(99, 100), true);
  assert.equal(isCompleteMessagePage(100, 100), false);
});

test("missing-column detection is tight and names the column", () => {
  const err = {
    code: "PGRST204",
    message: "Could not find the 'follow_ups' column of 'messages' in the schema cache",
  };
  assert.equal(isMissingColumnError(err), true);
  assert.equal(missingColumnName(err), "follow_ups");
  assert.equal(
    dropMissingColumn("id, follow_ups, pinned", err),
    "id, pinned"
  );
  // Unrelated error merely mentioning "column" must not downgrade.
  assert.equal(
    isMissingColumnError({ message: "column value out of range" }),
    false
  );
});
