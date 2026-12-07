import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// RAG Space assignment (B-P2-2, 2026-12-07): a document's `space_id`
// must be a Space the caller owns. The guarantee now lives in TWO
// places — the DB policy (migration 0034, which rejects a foreign
// space on insert) and the code check in this route, which stays as
// the friendly pre-upload 400.
//
// No jsdom in this suite and the route is not importable under
// node --experimental-strip-types (extensionless "@/" imports), so —
// like the P2-15 share-comments route test — these pin the wiring
// in source. The DB half is pinned in
// supabase/migrations/0034_linked_resource_ownership.test.ts; the
// live proof (upload to a foreign Space is rejected; upload to an
// owned Space still lands) is the user's own step after the
// SQL-editor apply.
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("RAG upload verifies the Space belongs to the caller before uploading", () => {
  // The ownership read must run against the caller's own spaces.
  const spaceCheck = route.indexOf('from("spaces")');
  assert.ok(spaceCheck !== -1, "the route must read the spaces table");
  assert.ok(
    route.includes('.eq("user_id", caller.userId)'),
    "the space read must be scoped to the caller"
  );
  assert.ok(
    route.includes('.eq("id", spaceId)'),
    "the space read must be for the requested spaceId"
  );
  // And it must run BEFORE the file reaches storage: a foreign
  // space must fail fast, not upload-then-fail at the insert.
  const upload = route.indexOf(".upload(");
  assert.ok(upload !== -1, "the route must upload to storage");
  assert.ok(
    spaceCheck < upload,
    "the space-ownership check must run before the storage upload"
  );
});

test("RAG upload rejects a foreign Space with a 400", () => {
  assert.ok(
    route.includes('return ragError(400, "That Space does not exist.");'),
    "a Space that is not the caller's must return 400, not 500"
  );
  // The rejection must sit between the space read and the upload.
  const spaceCheck = route.indexOf('from("spaces")');
  const reject = route.indexOf('"That Space does not exist."');
  const upload = route.indexOf(".upload(");
  assert.ok(
    spaceCheck < reject && reject < upload,
    "the 400 must fire after the space read and before the upload"
  );
});

test("RAG upload inserts only the verified spaceId", () => {
  // The insert must carry the spaceId that passed the ownership
  // check — never a raw form value.
  assert.ok(
    route.includes("space_id: spaceId,"),
    "the insert must use the verified spaceId"
  );
  assert.ok(
    !route.includes("space_id: spaceIdRaw"),
    "the insert must never use the raw caller-supplied value"
  );
});

test("RAG upload documents migration 0034 as the DB backstop", () => {
  assert.ok(
    route.includes("migration 0034"),
    "the route must name the migration that enforces the rule at the DB"
  );
  assert.ok(
    route.includes("rag_documents policy"),
    "the route must name the policy that backs the code check"
  );
});
