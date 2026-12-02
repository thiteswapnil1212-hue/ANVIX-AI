import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P6 sidebar empty-then-loads (2026-12-01): the load effect awaited
// every guest-conversation sync BEFORE the first setConversationList,
// so the sidebar sat empty while the imports ran; and a null
// fetchConversationList returned early without setting cloudReady,
// with effect deps [user] only, so nothing ever retried.
//
// No jsdom in this suite, so — like the P0b/P3/P5 tests — these pin
// the mechanism the live check verifies (sign in fresh, sidebar
// threads appear within seconds; a failed first fetch retries and
// recovers). The instrument-and-time step (which fetch is slow, how
// long the import loop takes live) still needs the parent's browser
// task — recorded as pending.
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

function loadEffectBody(source: string): string {
  const start = source.indexOf(
    "// On sign-in: load the conversation LIST first"
  );
  assert.ok(start !== -1, "the sign-in load effect must exist");
  const end = source.indexOf("}, [user]);", start);
  assert.ok(end !== -1, "the load effect must end with deps [user]");
  return source.slice(start, end);
}

test("P6 sidebar: the cloud list renders before the guest import loop", () => {
  const body = loadEffectBody(chatLayout);
  const setList = body.indexOf("setConversationList(cloudList)");
  assert.ok(setList !== -1, "the effect must set the cloud list");
  const importLoop = body.indexOf("for (const conversation of missing)");
  assert.ok(importLoop !== -1, "the guest import loop must exist");
  assert.ok(
    setList < importLoop,
    "setConversationList must run BEFORE the import loop awaits syncs"
  );
  assert.ok(
    body.includes("cloudReadyRef.current = true;"),
    "cloudReady must be set with the cloud list, not after the import"
  );
  const cloudReady = body.indexOf("cloudReadyRef.current = true;");
  assert.ok(
    cloudReady < importLoop,
    "cloudReady must be set before the import loop runs"
  );
});

test("P6 sidebar: a null list fetch retries instead of returning early", () => {
  const body = loadEffectBody(chatLayout);
  assert.ok(
    body.includes("for (let attempt = 0; attempt < 3 && !list; attempt++)"),
    "the fetch must retry up to 3 attempts while the list is null"
  );
  assert.ok(
    !body.includes("const list = await fetchConversationList(userId);\n      if (cancelled || !list) return;"),
    "a single fetch followed by an early return must be gone"
  );
});

test("P6 sidebar: imported guests merge in afterwards without switching threads", () => {
  const body = loadEffectBody(chatLayout);
  assert.ok(
    body.includes("setConversationList((prev) => {"),
    "the import must merge into the rendered list via a functional update"
  );
  assert.ok(
    body.includes("importedMetas.filter((meta) => !seen.has(meta.id))"),
    "the merge must dedupe by id"
  );
  const activePicks = body.match(/setActiveConversationId\(activeId\);/g) ?? [];
  assert.equal(
    activePicks.length,
    1,
    "the active thread is picked exactly once, from the cloud list — never re-picked after the import merge"
  );
});
