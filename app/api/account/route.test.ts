import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// B-P1-4: account deletion used to swallow every Storage list
// error as `[]` and silently truncate at 1000 paths / depth 4, so
// a transient Storage failure at deletion time looked exactly like
// "user had no files" — the irreversible deleteUser ran while the
// files survived orphaned under <userId>/ with no owner left.
//
// No jsdom in this suite, so — like the webhook P1-13 tests — these
// pin the mechanism in source; the live check verifies the
// behaviour (a throwaway account whose Storage list fails gets a
// 500 "account unchanged" and keeps its account; a genuinely
// file-less account still deletes).
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("B-P1-4: storage list result distinguishes empty from failed from truncated", () => {
  assert.ok(
    route.includes("type StorageListResult"),
    "the list must return a discriminated result type, not string[]"
  );
  assert.ok(
    route.includes('{ status: "ok"; paths: string[] }'),
    "the ok case must carry the collected paths"
  );
  assert.ok(
    route.includes('{ status: "list-error" }'),
    "a failed list must be its own outcome, not an empty list"
  );
  assert.ok(
    route.includes('{ status: "truncated" }'),
    "a hit cap must be its own outcome, not a partial list"
  );
});

test("B-P1-4: a list error never reads as no files", () => {
  const fn = route.indexOf("async function listStoragePaths");
  assert.ok(fn > -1, "listStoragePaths must exist");
  const fnBody = route.slice(fn, route.indexOf("export async function DELETE"));
  assert.ok(
    fnBody.includes('if (error || !data) return { status: "list-error" }'),
    "a list error (or no data) must return list-error"
  );
  assert.ok(
    !/return \[\];/.test(fnBody),
    "the list helper must never return a bare empty array"
  );
});

test("B-P1-4: depth and path caps abort instead of silently truncating", () => {
  const fn = route.indexOf("async function listStoragePaths");
  const fnBody = route.slice(fn, route.indexOf("export async function DELETE"));
  assert.ok(
    fnBody.includes('if (depth > 4) return { status: "truncated" }'),
    "a subtree past the depth limit must report truncated, not []"
  );
  assert.ok(
    fnBody.includes('if (sub.status !== "ok") return sub;'),
    "a truncated sub-list must propagate up, not be swallowed"
  );
  assert.ok(
    fnBody.includes('return { status: "truncated" };'),
    "hitting the path cap must report truncated"
  );
  assert.ok(
    !fnBody.includes("slice(0, MAX_STORAGE_PATHS)"),
    "the list must never be silently sliced to the cap"
  );
  assert.ok(
    !fnBody.includes("break;"),
    "the walk must not break out of the loop at the cap"
  );
});

test("B-P1-4: a failed list aborts deletion with the unchanged-account 500", () => {
  const handler = route.indexOf("export async function DELETE");
  const handlerBody = route.slice(handler);
  const listError = handlerBody.indexOf('listed.status === "list-error"');
  assert.ok(listError > -1, "the handler must branch on list-error");
  const listErrorBlock = handlerBody.slice(listError, listError + 400);
  assert.ok(
    listErrorBlock.includes("500"),
    "a failed list must return 500"
  );
  assert.ok(
    listErrorBlock.includes(
      "Account deletion did not complete — your account is unchanged. Try again."
    ),
    "a failed list must use the same unchanged-account message as the remove-failure branch"
  );
  // The abort must run before the irreversible step.
  assert.ok(
    listError < handlerBody.indexOf("admin.deleteUser"),
    "the list-error abort must run before deleteUser"
  );
});

test("B-P1-4: a truncated list aborts deletion with an honest error", () => {
  const handler = route.indexOf("export async function DELETE");
  const handlerBody = route.slice(handler);
  const truncated = handlerBody.indexOf('listed.status === "truncated"');
  assert.ok(truncated > -1, "the handler must branch on truncated");
  const truncatedBlock = handlerBody.slice(truncated, truncated + 500);
  assert.ok(truncatedBlock.includes("500"), "a hit cap must return 500");
  assert.ok(
    truncatedBlock.includes("could not be fully listed"),
    "a hit cap must say the files could not be fully listed"
  );
  assert.ok(
    truncatedBlock.includes("your account is unchanged"),
    "a hit cap must say the account is unchanged"
  );
  assert.ok(
    truncated < handlerBody.indexOf("admin.deleteUser"),
    "the truncated abort must run before deleteUser"
  );
});

test("B-P1-4: a genuinely empty list still proceeds to deletion", () => {
  const handler = route.indexOf("export async function DELETE");
  const handlerBody = route.slice(handler);
  // The ok path reads `listed.paths` and only removes when non-empty.
  assert.ok(
    handlerBody.includes("const paths = listed.paths;"),
    "the handler must use the listed paths from the ok result"
  );
  assert.ok(
    handlerBody.includes("if (paths.length > 0)"),
    "an empty ok list must skip the remove call and proceed"
  );
  assert.ok(
    handlerBody.indexOf("admin.deleteUser") >
      handlerBody.indexOf("const paths = listed.paths;"),
    "deleteUser must still run after a successful empty list"
  );
});

// B-P2-3: a deleted user's display name survived on other people's
// shares — only author_user_id was nulled by the cascade, while
// author_name stayed — contradicting the deletion UI copy
// ("Comments you left on other people's shares stay, with your
// name removed"). The fix anonymises the caller's comments before
// deleteUser. No live DB here, so these pin the mechanism in
// source; the live check (a throwaway account's comments on
// another share read "Anonymous" after deletion) is the user's
// step — and it depends on the F0 verdict + migration 0029 having
// applied, since the live share_comments may still be the dead
// 0007 shape with no author_user_id column.
test("B-P2-3: the handler anonymises the caller's share comments before deleteUser", () => {
  const handler = route.indexOf("export async function DELETE");
  const handlerBody = route.slice(handler);
  const anonymise = handlerBody.indexOf('.from("share_comments")');
  assert.ok(anonymise > -1, "the handler must touch share_comments");
  const anonymiseBlock = handlerBody.slice(anonymise, anonymise + 300);
  assert.ok(
    anonymiseBlock.includes('.update({ author_name: "Anonymous" })'),
    "the caller's comments must be renamed to 'Anonymous'"
  );
  assert.ok(
    anonymiseBlock.includes('.eq("author_user_id", userId)'),
    "the anonymisation must be scoped to the caller's own comments"
  );
  assert.ok(
    anonymise < handlerBody.indexOf("admin.deleteUser"),
    "the anonymisation must run before deleteUser — after it, the cascade nulls author_user_id and the rows are unfindable"
  );
});

test("B-P2-3: a shape-mismatch anonymisation failure is logged, not fatal", () => {
  // Defensive by design: if live share_comments is still the dead
  // 0007 shape (no author_user_id column), the update errors —
  // blocking an account deletion over a comments-table shape
  // mismatch would be worse than a surviving display name.
  const handler = route.indexOf("export async function DELETE");
  const handlerBody = route.slice(handler);
  const anonymise = handlerBody.indexOf('.from("share_comments")');
  const block = handlerBody.slice(anonymise, anonymise + 600);
  assert.ok(
    block.includes("anonymiseError"),
    "the anonymisation error must be captured, not thrown"
  );
  assert.ok(
    block.includes("console.error"),
    "a failed anonymisation must be logged"
  );
  // No 500/abort between the anonymisation and deleteUser.
  const between = handlerBody.slice(
    anonymise,
    handlerBody.indexOf("admin.deleteUser")
  );
  assert.ok(
    !between.includes("accountError(500"),
    "a failed anonymisation must not abort the deletion"
  );
});
