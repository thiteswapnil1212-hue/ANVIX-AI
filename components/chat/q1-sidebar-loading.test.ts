import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q1-2: the sidebar flashed a false "No chats yet" for ~10-20s on
// sign-in — ChatSidebar.tsx rendered the empty state whenever the
// thread list was empty, with no initial-loading guard (only
// loadingMoreThreads exists, for pagination). The fix adds a
// conversations-loading state from the first list fetch: a skeleton
// until the first resolve, empty state only after a resolved empty
// list.
//
// No jsdom in this suite, so — like the P6 sidebar-load tests —
// these pin the mechanism in source; the live check verifies the
// behaviour (reload /chat with existing chats — the list must never
// show "No chats yet" while loading).

const chatSidebar = readFileSync(
  new URL("./ChatSidebar.tsx", import.meta.url),
  "utf8"
);
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

test("Q1-2: ChatSidebar takes a conversationsLoading prop", () => {
  assert.ok(
    chatSidebar.includes("conversationsLoading?: boolean;"),
    "the prop must be declared on ChatSidebarProps"
  );
  assert.ok(
    chatSidebar.includes("conversationsLoading = false,"),
    "the prop must default to false"
  );
});

test("Q1-2: loading shows a skeleton, resolved-empty shows the empty state", () => {
  const skeletonAt = chatSidebar.indexOf('aria-label="Loading chats"');
  assert.ok(skeletonAt !== -1, "a loading skeleton must exist");
  const emptyAt = chatSidebar.indexOf("No chats yet");
  assert.ok(emptyAt !== -1, "the empty state must still exist");
  const loadingBranch = chatSidebar.indexOf(
    ") : conversationsLoading ? (",
    skeletonAt - 700
  );
  assert.ok(
    loadingBranch !== -1 && loadingBranch < skeletonAt,
    "the skeleton must sit in a conversationsLoading branch"
  );
  assert.ok(
    skeletonAt < emptyAt,
    "the skeleton branch must come before the empty state, so loading wins over empty"
  );
  const skeletonBlock = chatSidebar.slice(skeletonAt, skeletonAt + 400);
  assert.ok(
    skeletonBlock.includes("animate-pulse"),
    "the skeleton must pulse"
  );
});

test("Q1-2: the empty state is unreachable while loading", () => {
  // The list area's final else is the empty state; the branch
  // directly above it must be the loading branch, not the
  // "No matching chats" branch (which needs hasThreads).
  const emptyAt = chatSidebar.indexOf("No chats yet");
  const before = chatSidebar.slice(Math.max(0, emptyAt - 3000), emptyAt);
  assert.ok(
    before.includes(") : conversationsLoading ? ("),
    "the empty state must be gated behind the loading branch"
  );
});

test("Q1-2: ChatLayout owns a conversationsLoaded state", () => {
  assert.ok(
    chatLayout.includes(
      "const [conversationsLoaded, setConversationsLoaded] = useState(false);"
    ),
    "ChatLayout must own the loaded flag, false until the first resolve"
  );
});

test("Q1-2: the flag flips true on the first list resolve and on exhausted retries", () => {
  // Branch A: the resolved list is the merged list (cloud list plus
  // preserved unflushed local-only conversations).
  const setList = chatLayout.indexOf("setConversationList(mergedList);");
  assert.ok(setList !== -1, "the cloud list must be set on resolve");
  const afterSetList = chatLayout.slice(setList, setList + 200);
  assert.ok(
    afterSetList.includes("setConversationsLoaded(true);"),
    "the flag must flip true right after the list is set"
  );
  assert.ok(
    chatLayout.includes("if (!list) {\n        setConversationsLoaded(true);"),
    "a failed fetch (all retries exhausted) must also clear the skeleton"
  );
});

test("Q1-2: both sidebar instances receive conversationsLoading", () => {
  const passes = chatLayout.match(
    /conversationsLoading=\{user !== null && !conversationsLoaded\}/g
  ) ?? [];
  assert.equal(
    passes.length,
    2,
    "desktop and mobile sidebars must both get the loading prop"
  );
});
