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
  // Branch A: the rendered list is the cloud list merged with
  // preserved unflushed local-only conversations — the merge must
  // still happen before the import loop, and cloudReady with it.
  const setList = body.indexOf("setConversationList(mergedList)");
  assert.ok(setList !== -1, "the effect must set the merged list");
  assert.ok(
    body.includes(
      "const mergedList = sortConversations([...cloudList, ...preserved]);"
    ),
    "the merged list must be the cloud list plus preserved local-only chats"
  );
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

// A6 item 35: sidebar "Loading more chats…" disabled + Space filter
// empties the list. Diagnosis (code, not guessed):
//   (a) handleLoadMoreConversations sets loadingMoreConversations
//       then awaits fetchConversationList, which has NO timeout /
//       AbortSignal / retry (lib/supabase/cloud.ts) — a hung query
//       never settles, so the try/finally never resets the flag and
//       the button stays disabled forever; the guard also swallows
//       every later click. The initial-list effect retries 3x, the
//       load-more path retries 0x. The real fix (timeout/abort in
//       the fetch or the handler) lives in ChatLayout/cloud.ts —
//       NOT this lane's files — so the sidebar-side fixes here are:
//       pagination stays rendered while filtered, a stuck-load note
//       after 15s, and a clear-filter escape hatch.
//   (b) spaceFilteredThreadIds is an empty Set for a 0-chat Space,
//       and the old filter dropped every thread — including the open
//       chat. The open chat must always survive the filter.
//   (c) a Space's instructions ARE reachable (spaces[].instructions)
//       but were only visible behind the ⋯ → Instructions… editor;
//       its documents were NOT reachable from the sidebar's props
//       (GET /api/rag/documents takes no space filter), so the card
//       pointed at Settings instead of faking a list. I-24 closes
//       this: ChatLayout loads the documents once per sign-in and
//       feeds the active Space's slice as spaceDocuments — the card
//       lists them, with the Settings pointer kept for add/remove.
//
// No jsdom in this suite, so — like the P6 tests above — these pin
// the mechanism in source; the live check verifies the behaviour
// (open chat stays listed under a 0-chat Space; "Show more chats"
// reachable while filtered; active Space instructions visible).
const chatSidebar = readFileSync(
  new URL("./ChatSidebar.tsx", import.meta.url),
  "utf8"
);
const spacesSection = readFileSync(
  new URL("./SpacesSection.tsx", import.meta.url),
  "utf8"
);

test("A6 item 35 (b): the Space filter never hides the open chat", () => {
  const filterAt = chatSidebar.indexOf(
    "if (spaceFilteredThreadIds) {"
  );
  assert.ok(filterAt !== -1, "the Space filter must exist");
  const block = chatSidebar.slice(filterAt, filterAt + 400);
  assert.ok(
    block.includes("spaceFilteredThreadIds.has(thread.id)"),
    "the filter must still keep the Space's own chats"
  );
  assert.ok(
    block.includes("thread.id === activeThread"),
    "the open chat must survive the filter even when it is not in the Space"
  );
  const memoDeps = chatSidebar.indexOf(
    "spaceFilteredThreadIds, activeThread]);"
  );
  assert.ok(
    memoDeps !== -1,
    "the filter memo must depend on activeThread, or a thread switch would not re-filter"
  );
});

test("A6 item 35 (a): pagination renders while the list is filtered empty", () => {
  assert.ok(
    chatSidebar.includes("const loadMoreSection = hasMoreThreads ? ("),
    "the load-more control must be built once, outside the results branch"
  );
  const noResultsAt = chatSidebar.indexOf("No chats in");
  assert.ok(noResultsAt !== -1, "the filtered-empty branch must exist");
  const afterNoResults = chatSidebar.slice(noResultsAt, noResultsAt + 2500);
  assert.ok(
    afterNoResults.includes("{loadMoreSection}"),
    "the no-results branch must also render the load-more control"
  );
  assert.ok(
    chatSidebar.includes('disabled={loadingMoreThreads}'),
    "the button must disable only while a load is actually in flight"
  );
});

test("A6 item 35 (a): a stuck load says so after 15s instead of sitting dead", () => {
  assert.ok(
    chatSidebar.includes("const LOAD_MORE_STUCK_MS = 15_000;"),
    "the stuck threshold must be 15s"
  );
  assert.ok(
    chatSidebar.includes("Still loading — this is taking longer than usual."),
    "the stuck note must explain the dead button"
  );
  const watchdogAt = chatSidebar.indexOf("() => setLoadMoreStuck(true)");
  assert.ok(watchdogAt !== -1, "the watchdog timer must set the stuck state");
  const watchdogBlock = chatSidebar.slice(
    Math.max(0, watchdogAt - 1200),
    watchdogAt + 200
  );
  assert.ok(
    watchdogBlock.includes("clearTimeout(timer)"),
    "the watchdog timer must be cleared when the load settles"
  );
  assert.ok(
    watchdogBlock.includes("if (!loadingMoreThreads) {"),
    "the watchdog must reset when no load is in flight"
  );
});

test("A6 item 35 (a+b): clearing from the empty-filter state also clears the Space filter", () => {
  const clearAt = chatSidebar.indexOf("Clear search &amp; filters");
  assert.ok(clearAt !== -1, "the clear-filters button must exist");
  const before = chatSidebar.slice(Math.max(0, clearAt - 900), clearAt);
  assert.ok(
    before.includes("onSelectSpace(null);"),
    "clearing must also clear the Space filter, or the list stays empty with no way out"
  );
});

test("A6 item 35 (c): the active Space card shows its instructions, with an edit path", () => {
  assert.ok(
    spacesSection.includes(
      "const activeSpace = spaces.find((space) => space.id === activeSpaceId) ?? null;"
    ),
    "the card must resolve the active Space from the spaces prop"
  );
  assert.ok(
    spacesSection.includes("aria-label={`Active Space ${activeSpace.name}`}"),
    "the active-Space card must exist"
  );
  assert.ok(
    spacesSection.includes("{activeSpace.instructions}"),
    "the card must render the Space's own instructions text"
  );
  assert.ok(
    spacesSection.includes('"Edit instructions…"'),
    "the card must offer editing the instructions it shows"
  );
  assert.ok(
    spacesSection.includes("No shared instructions yet."),
    "a Space without instructions must say so, not render a blank card"
  );
});

test("I-24: the active Space card lists its documents, fed by ChatLayout", () => {
  const cardAt = spacesSection.indexOf("Active Space ${activeSpace.name}");
  assert.ok(cardAt !== -1, "the active-Space card must exist");
  const card = spacesSection.slice(cardAt, cardAt + 4000);
  // The list itself: titles rendered from the prop, with a status
  // label while a document is still ingesting.
  assert.ok(
    card.includes("spaceDocuments.map((doc) => ("),
    "the card must render the spaceDocuments list"
  );
  assert.ok(
    card.includes("{doc.title}"),
    "each listed document must show its title"
  );
  assert.ok(
    card.includes('doc.status !== "ready"'),
    "a document still ingesting must show its status, not look ready"
  );
  // Empty, honestly: no documents → the empty state, never a
  // faked list; add/remove still points at Settings.
  assert.ok(
    card.includes("No documents in this Space yet."),
    "an empty Space must say so"
  );
  assert.ok(
    card.includes("Add or remove documents in Settings"),
    "add/remove must still point at Settings, where uploads live"
  );
  // The feed: ChatLayout loads the list once per sign-in and
  // passes the active Space's slice to both sidebars; ChatSidebar
  // forwards it to this section.
  assert.ok(
    chatLayout.includes('fetch("/api/rag/documents"'),
    "ChatLayout must load the documents list"
  );
  assert.ok(
    chatLayout.includes("spaceDocuments={activeSpaceDocuments}"),
    "ChatLayout must pass the active Space's documents to the sidebar"
  );
  assert.ok(
    chatSidebar.includes("spaceDocuments={spaceDocuments}"),
    "ChatSidebar must forward spaceDocuments to SpacesSection"
  );
  assert.ok(
    spacesSection.includes("spaceDocuments?: SpaceDocument[];"),
    "SpacesSection must take the documents as a prop, not fetch them"
  );
});

test("A6 item 35 (a, root fix): the load-more fetch races a timeout so a hung page can never stick the flag", () => {
  const handlerAt = chatLayout.indexOf("const handleLoadMoreConversations");
  assert.ok(handlerAt !== -1, "the load-more handler must exist");
  const handler = chatLayout.slice(handlerAt, handlerAt + 3000);
  assert.ok(
    handler.includes("Promise.race(["),
    "the page fetch must race against a timeout"
  );
  assert.ok(
    handler.includes("fetchConversationList(user.id, {"),
    "the race must still fetch the next page"
  );
  assert.ok(
    handler.includes("setTimeout(() => resolve(null), LOAD_MORE_TIMEOUT_MS)"),
    "the timeout leg must resolve null, so the existing null-page path runs"
  );
  assert.ok(
    chatLayout.includes("const LOAD_MORE_TIMEOUT_MS = 15_000;"),
    "the timeout must be 15s, matching the sidebar's LOAD_MORE_STUCK_MS"
  );
  assert.ok(
    handler.includes("setLoadingMoreConversations(false);"),
    "the finally must still reset the flag on the timeout path"
  );
});
