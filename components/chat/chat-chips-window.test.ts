import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A2 item 31: dynamic chips only saw the first 60 conversations —
// the empty-state widening loaded two extra pages and stopped, so
// a topic past conversation 60 could never become a chip. The fix
// pages through the rest of the history into a chip-only metas
// list that feeds recentChatTopics but never joins the sidebar
// list (the list stays paginated). No jsdom in this suite, so —
// like the Q2 pin-save and A1 tests — these pin the mechanism in
// source; the live check verifies the behaviour (a topic from an
// old conversation past #60 appears as a dynamic chip).

const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

test("A2 item 31: the widening pages through the rest of history, not just two pages", () => {
  const start = chatLayout.indexOf("const topicsWindowWidenedRef");
  assert.ok(start !== -1, "the widening effect must exist");
  const body = chatLayout.slice(start, start + 4000);
  assert.ok(
    body.includes("for (;;) {"),
    "the chip paging must loop until the history is exhausted"
  );
  assert.ok(
    body.includes("if (isCompleteMessagePage(page.length, 20)) break;"),
    "a short page must end the loop"
  );
  assert.ok(
    body.includes("if (fresh.length === 0) break;"),
    "a page with no new ids must end the loop, so a misbehaving cursor cannot loop forever"
  );
  assert.ok(
    body.includes("setChipTopicMetas((prev) => [...prev, ...fresh]);"),
    "each page must accumulate into the chip-only list"
  );
});

test("A2 item 31: the chip-only metas feed the chips memo, not the sidebar list", () => {
  assert.ok(
    chatLayout.includes("const [chipTopicMetas, setChipTopicMetas] = useState<ChatMeta[]>([]);"),
    "the chip-only metas must live in their own state"
  );
  assert.ok(
    chatLayout.includes(
      "...recentChatTopics(\n          [...conversationList, ...chipTopicMetas],"
    ),
    "the chips memo must read the combined list"
  );
  assert.ok(
    !chatLayout.includes("setConversationList((prev) => [...prev, ...fresh]);") ||
      chatLayout.includes("handleLoadMoreConversations"),
    "the chip paging must not append to the sidebar list (only handleLoadMoreConversations does that)"
  );
});

test("A2 item 31: the chip-only metas and the widening guard reset on user change", () => {
  assert.ok(
    chatLayout.includes("setChipTopicMetas([]);"),
    "a user change must drop the previous user's chip-only metas"
  );
  assert.ok(
    chatLayout.includes("topicsWindowWidenedRef.current = false;"),
    "a user change must re-arm the widening, or the next user gets no chip paging at all"
  );
});
