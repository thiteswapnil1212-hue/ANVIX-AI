import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q2-2: reloading ~1s after pinning lost the pin, with no saving
// indicator. The pin toggle only did setMessagesById and waited
// out the ~900 ms debounced sync; a reload in that window killed
// the write before the timer fired (the pagehide flush is
// fire-and-forget and can die with the tab). The fix flushes
// immediately on toggle and shows "Saving…" in the pinned strip
// until a flush fully completes.
//
// No jsdom in this suite, so — like the P6 sidebar-load tests —
// these pin the mechanism in source; the live check verifies the
// behaviour (pin → reload immediately → pin survives, strip shows
// Saving… while the write is in flight).

const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);
const messageList = readFileSync(
  new URL("./MessageList.tsx", import.meta.url),
  "utf8"
);

function toggleBody(source: string): string {
  const start = source.indexOf("const handleToggleMessagePin");
  assert.ok(start !== -1, "handleToggleMessagePin must exist");
  const end = source.indexOf("},", start);
  assert.ok(end !== -1, "the toggle callback must close");
  return source.slice(start, end);
}

test("Q2-2: the pin toggle flows through the debounced cloud sync", () => {
  const body = toggleBody(chatLayout);
  assert.ok(
    body.includes("setMessagesById"),
    "the toggle must change messagesById, which the debounced sync effect watches"
  );
  assert.ok(
    chatLayout.includes("}, [conversationList, messagesById, user, flushCloudSync]);"),
    "the debounced sync effect must depend on messagesById"
  );
  assert.ok(
    chatLayout.includes("await syncConversation("),
    "flushCloudSync must persist via syncConversation"
  );
});

test("Q2-2: the pin toggle flushes immediately instead of waiting out the debounce", () => {
  const body = toggleBody(chatLayout);
  assert.ok(
    body.includes("void flushCloudSync("),
    "the toggle must call flushCloudSync in the same tick"
  );
  assert.ok(
    body.includes("messagesByIdRef.current"),
    "the immediate flush must read the ref-held lists (state has not re-rendered yet)"
  );
  assert.ok(
    body.includes("if (cloudReadyRef.current)"),
    "the immediate flush must be gated on cloudReady, like the debounced effect"
  );
});

test("Q2-2: the pagehide/visibility flush already exists as the backstop", () => {
  // The Q2 fix asked to reuse this pattern — it was already in
  // place for the debounced sync (P1-20), so the pin fix adds the
  // immediate flush on top instead of duplicating it.
  assert.ok(
    chatLayout.includes('window.addEventListener("pagehide", flush);'),
    "the tab-close flush must exist"
  );
  assert.ok(
    chatLayout.includes(
      'document.addEventListener("visibilitychange", onVisibilityChange);'
    ),
    "the visibility flush must exist"
  );
});

test("Q2-2: the toggle raises pinSaving until a flush completes", () => {
  const body = toggleBody(chatLayout);
  assert.ok(
    body.includes("setPinSaving(true);"),
    "the toggle must raise the pin-saving flag"
  );
  assert.ok(
    body.includes("setSyncPending(true);"),
    "the toggle must mark the sync pending at once"
  );
  assert.ok(
    chatLayout.includes(
      "const [pinSaving, setPinSaving] = useState(false);"
    ),
    "ChatLayout must own the pinSaving flag"
  );
  assert.ok(
    chatLayout.includes("pinsSaving={pinSaving}"),
    "the flag must reach MessageList"
  );
});

test("Q2-2: the pinned strip shows Saving… while pinsSaving", () => {
  assert.ok(
    messageList.includes("pinsSaving?: boolean;"),
    "MessageList must take a pinsSaving prop"
  );
  const stripAt = messageList.indexOf("Pinned ({pinnedEntries.length})");
  assert.ok(stripAt !== -1, "the pinned strip header must exist");
  const after = messageList.slice(stripAt, stripAt + 500);
  assert.ok(
    after.includes("{pinsSaving && ("),
    "the strip must render a pinsSaving-gated indicator"
  );
  assert.ok(after.includes("Saving…"), "the indicator must read Saving…");
  assert.ok(
    after.includes('role="status"'),
    "the indicator must be a live status"
  );
});

// A2 item 2: Regenerate dropped the pin — the old answer was
// truncated away and the fresh answer was born unpinned, so the
// Pinned strip lost the message and switching variants showed it
// unpinned. The pin belongs to the assistant slot: the regenerate
// path carries it onto the fresh answer. Live check: pin →
// Regenerate → reload → pin survives, on the new answer and on
// every variant switch.
function regenerateBody(source: string): string {
  const start = source.indexOf("const handleRegenerateMessage");
  assert.ok(start !== -1, "handleRegenerateMessage must exist");
  const end = source.indexOf("},", start);
  assert.ok(end !== -1, "the regenerate callback must close");
  return source.slice(start, end);
}

test("A2 item 2: Regenerate passes the old answer's pin to the fresh answer", () => {
  const body = regenerateBody(chatLayout);
  assert.ok(
    body.includes("assistantMessage.pinned === true"),
    "regenerate must read the old answer's pin"
  );
  assert.ok(
    body.includes("...(assistantMessage.pinned === true ? { pinned: true } : {})"),
    "regenerate must pass the pin through only when the old answer was pinned"
  );
});

test("A2 item 2: handleSend stamps the carried pin on the new assistant message", () => {
  // RL P1: `extra` also carries `isResend` — retry / edit /
  // regenerate re-send an existing turn, so they are flagged and
  // never count as follow-through evidence for the bandit.
  assert.ok(
    chatLayout.includes("extra?: { seedVariants?: string[]; pinned?: boolean; isResend?: boolean }"),
    "handleSend's extra must carry the pin alongside the seed variants"
  );
  assert.ok(
    chatLayout.includes("...(extra?.pinned ? { pinned: true } : {}),"),
    "the new assistant message must carry pinned:true when the regenerate path passed it"
  );
});
