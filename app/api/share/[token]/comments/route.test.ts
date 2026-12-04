import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-15: share comments were anonymous-by-construction with a
// client-supplied author name (authorUserId: null always), so anyone
// holding a comment-access link could post as the owner's display
// name. The author must now be bound server-side to the verified
// session, and unauthenticated comments must stay "Anonymous".
//
// No jsdom in this suite and the route is not importable under
// node --experimental-strip-types (extensionless "@/" imports), so —
// like the P1-13 webhook test — these pin the wiring in source. The
// author-resolution logic itself is unit-tested in
// lib/share/store.test.ts.
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("P2-15: the route verifies the session token and resolves the author server-side", () => {
  assert.ok(
    route.includes("verifyAccessToken(getBearerToken(req))"),
    "the route must verify the caller's access token when present"
  );
  assert.ok(
    route.includes("resolveShareCommentAuthor("),
    "the route must resolve the author through the server-side helper"
  );
  const resolvedAt = route.indexOf("resolveShareCommentAuthor(");
  const addAt = route.indexOf("addShareComment(serviceSupabase, {");
  assert.ok(
    resolvedAt !== -1 && resolvedAt < addAt,
    "the author must be resolved before the comment is stored"
  );
});

test("P2-15: the stored comment carries the resolved author, never a client-supplied name", () => {
  assert.ok(
    route.includes("authorUserId: author.authorUserId"),
    "the stored comment must carry the verified user id"
  );
  assert.ok(
    route.includes("authorName: author.authorName"),
    "the stored comment must carry the server-resolved name"
  );
  assert.ok(
    !route.includes("authorUserId: null"),
    "authorUserId must no longer be hardcoded to null"
  );
  assert.ok(
    !route.includes("body.name"),
    "the route must never read a client-supplied name"
  );
  assert.ok(
    !route.includes('"Guest"'),
    "the Guest default must be gone — unauthenticated comments are Anonymous"
  );
});
