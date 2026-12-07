import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Home header fixes (2026-12-06, from the user's screenshot):
// (1) the Voice chat (beta) block is removed from the empty state,
// (2) the sidebar chat preview wraps to two lines instead of
// truncating mid-word at one line, (3) the desktop header band is
// unified — main top bar and sidebar header share one 64px height
// and one 40px logo mark, so the logo is fixed, not removed.
// No jsdom in this suite, so these tests pin the mechanism the
// live check verifies, so a later edit cannot silently break it.
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);
const threadRow = readFileSync(
  new URL("./ThreadRow.tsx", import.meta.url),
  "utf8"
);

// (1) — no VoiceChatButton anywhere in ChatLayout: neither the
// import nor the empty-state mount. The component file itself
// stays (the composer mic / dictation is a separate feature).
test("home fix 1: the empty state mounts no Voice chat (beta) block", () => {
  assert.ok(
    !chatLayout.includes("VoiceChatButton"),
    "ChatLayout must not import or render VoiceChatButton"
  );
  assert.ok(
    !chatLayout.includes("Voice chat (beta)"),
    "ChatLayout must not carry the beta voice caption"
  );
});

// (2) — the preview wraps to two lines; the row has no fixed
// height, so it grows and the icon/title/folder stay aligned.
test("home fix 2: the sidebar preview wraps to two lines", () => {
  assert.ok(
    threadRow.includes("line-clamp-2 break-words text-[10px]"),
    "the preview must use line-clamp-2, not single-line truncate"
  );
  assert.ok(
    !threadRow.includes("mt-1 truncate text-[10px]"),
    "the preview must not be single-line truncate anymore"
  );
});

// (3) — the F6 desktop bar (sidebar open) is 64px tall with a
// 40px mark, matching the sidebar header beside it.
test("home fix 3: the desktop top bar shares the sidebar header's 64px band", () => {
  const bar = chatLayout.slice(
    chatLayout.indexOf("F6: DESKTOP BAR — SIDEBAR OPEN"),
    chatLayout.indexOf("MESSAGES + INPUT")
  );
  assert.ok(bar.length > 0, "the F6 desktop bar block must exist");
  assert.ok(
    bar.includes("h-16"),
    "the desktop bar must be h-16 (64px), not the old h-11"
  );
  assert.ok(
    bar.includes("width={40}"),
    "the desktop bar logo must be the 40px mark, not 32px"
  );
  assert.ok(
    !bar.includes("h-11"),
    "the desktop bar must not keep the old 44px height"
  );
});

test("home fix 3: the sidebar header is 64px tall too (py-3 + 40px mark)", () => {
  const header = chatLayout.slice(
    chatLayout.indexOf(
      "justify-between\n                  border-b\n                  border-[#3F3F46]"
    ),
    chatLayout.indexOf(
      "justify-between\n                  border-b\n                  border-[#3F3F46]"
    ) + 1000
  );
  assert.ok(
    header.includes("py-3"),
    "the sidebar header must be py-3 (64px with the 40px mark)"
  );
  assert.ok(
    header.includes("width={40}"),
    "the sidebar header logo must stay the 40px mark"
  );
});

// F-P1-1 (2026-12-07, live audit): on a 0-chat account the home
// showed stale stored inferred labels ("More on photosynthesis")
// under "Based on your recent chats" — the labels survive chat
// deletion until the next inference run or a manual Clear. These
// tests pin the wiring the pure-function tests cannot: the gate
// in ChatLayout, and the chat-count plumbing down to the panel.
// No jsdom in this suite, so they read source like the tests above.
const chatSidebar = readFileSync(
  new URL("./ChatSidebar.tsx", import.meta.url),
  "utf8"
);
const personalisePanel = readFileSync(
  new URL("../personalisation/PersonalisePanel.tsx", import.meta.url),
  "utf8"
);

test("F-P1-1: ChatLayout gates the inferred-label half on loaded chat existence", () => {
  const memo = chatLayout.slice(
    chatLayout.indexOf("const dynamicChips = useMemo"),
    chatLayout.indexOf("Rotation memory: record the shown set")
  );
  assert.ok(memo.length > 0, "the dynamicChips memo must exist");
  // The gate: list fetch resolved AND at least one loaded
  // conversation (list + chip-only metas).
  assert.ok(
    memo.includes("conversationsLoaded &&"),
    "the gate must require conversationsLoaded (no flash while loading)"
  );
  assert.ok(
    memo.includes("conversationList.length + chipTopicMetas.length > 0"),
    "the gate must count loaded conversations (list + chip metas)"
  );
  assert.ok(
    memo.includes("hasChats,"),
    "the gate must be passed into buildDynamicChips"
  );
  // The memo must recompute when the list load resolves.
  assert.ok(
    memo.includes("conversationsLoaded,"),
    "conversationsLoaded must be a memo dep so the gate flips on load"
  );
});

test("F-P1-1: ChatLayout passes the loaded chat count to both sidebars", () => {
  const occurrences = chatLayout.split("personalisationChatCount={").length - 1;
  assert.equal(
    occurrences,
    2,
    "both ChatSidebar instances (desktop + mobile drawer) must get the count"
  );
  assert.ok(
    chatLayout.includes("conversationsLoaded\n                  ? conversationList.length + chipTopicMetas.length"),
    "the count must be undefined while loading, not zero"
  );
});

test("F-P1-1: ChatSidebar forwards the count to the Personalise panel", () => {
  assert.ok(
    chatSidebar.includes("personalisationChatCount?: number"),
    "ChatSidebar must accept the optional count prop"
  );
  assert.ok(
    chatSidebar.includes("chatCount={personalisationChatCount}"),
    "ChatSidebar must pass the count into PersonalisePanel"
  );
});

test("F-P1-1: the panel hides both label sections on a 0-chat account, fallback shows", () => {
  assert.ok(
    personalisePanel.includes("chatCount?: number"),
    "PersonalisePanel must accept the optional chatCount prop"
  );
  assert.ok(
    personalisePanel.includes("const hasNoChats = chatCount === 0;"),
    "the panel must treat exactly 0 (not undefined) as no chats"
  );
  assert.ok(
    personalisePanel.includes("shownInferredLabels.length > 0"),
    "the model-inferred section must render the gated list"
  );
  assert.ok(
    personalisePanel.includes("shownLabels.length > 0"),
    "the local-topic section must render the gated list"
  );
  assert.ok(
    personalisePanel.includes("shownInferredLabels.length === 0"),
    "the 'Nothing inferred yet' fallback must follow the gated lists"
  );
  // Clear stays available to purge the stale labels: hasSignals
  // still counts the RAW cache, not the gated lists.
  const hasSignals = personalisePanel.slice(
    personalisePanel.indexOf("const hasSignals ="),
    personalisePanel.indexOf("const banditOn =")
  );
  assert.ok(
    hasSignals.includes("cachedInferredLabels.length > 0"),
    "hasSignals must still count the raw cached labels so Clear stays enabled"
  );
  assert.ok(
    !hasSignals.includes("shownInferredLabels"),
    "hasSignals must not read the gated lists"
  );
});
