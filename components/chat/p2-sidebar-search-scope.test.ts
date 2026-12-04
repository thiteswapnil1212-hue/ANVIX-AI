import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-10: sidebar search covers every LOADED conversation's message
// bodies, not just the active thread's. The search itself
// (`searchChats`) already matched message bodies; the layout only
// handed it the active thread's messages. No jsdom in this suite,
// so — like the P6 sidebar-load test — these pin the wiring the
// live check verifies (open a second chat, go back, search a word
// that only appears in the second chat's messages — it matches).
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);
const chatSidebar = readFileSync(
  new URL("./ChatSidebar.tsx", import.meta.url),
  "utf8"
);

function sidebarThreadsBody(source: string): string {
  const start = source.indexOf("const sidebarThreads = useMemo(");
  assert.ok(start !== -1, "sidebarThreads memo must exist");
  const end = source.indexOf("  );", start);
  assert.ok(end !== -1, "sidebarThreads memo must end");
  return source.slice(start, end);
}

test("P2-10: sidebar threads carry every loaded conversation's messages", () => {
  const body = sidebarThreadsBody(chatLayout);
  assert.ok(
    body.includes("messagesById[conversation.id]"),
    "each thread must carry its own loaded messages"
  );
  assert.ok(
    !body.includes("conversation.id === activeConversationId"),
    "messages must no longer be gated on the active thread"
  );
});

test("P2-10: the sidebar signature fingerprints all loaded messages", () => {
  const start = chatLayout.indexOf("const sidebarSignature = useMemo(");
  assert.ok(start !== -1, "sidebarSignature memo must exist");
  const end = chatLayout.indexOf("}, [conversationList", start);
  assert.ok(end !== -1, "sidebarSignature memo must end");
  const body = chatLayout.slice(start, end);
  assert.ok(
    body.includes("hashMessages(messagesById[conversation.id] ?? [])"),
    "the signature must fingerprint every loaded conversation's messages"
  );
  assert.ok(
    !body.includes("activeConversationId"),
    "the signature must not depend on which thread is active"
  );
});

test("P2-10: the empty-state copy states the true scope", () => {
  assert.ok(
    chatSidebar.includes(
      "Search covers titles and message text in loaded chats"
    ),
    "the copy must say message text in loaded chats, not just titles and previews"
  );
  assert.ok(
    chatSidebar.includes("open a chat once to include its messages"),
    "the copy must say an unopened chat's messages are not searched"
  );
  assert.ok(
    !chatSidebar.includes("Search covers titles and message previews."),
    "the old understating copy must be gone"
  );
});
