import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A2 item 10: sidebar duplicates + mismatched previews.
//
// Q0 trace (code, not guessed): no path crosses previews between
// conversations — title/preview are per-row, keyed by id in the
// fetch, the upserts and the commit. What the live audit saw has
// two real mechanisms in code:
//   (a) the stored preview is written at send time and only
//       rewritten when a sync flush lands, so a tab closed
//       mid-stream (or a failed sync, the P0 era) leaves
//       preview == the prompt while the reply is already in
//       memory — rows read title == preview, and same-titled
//       chats ("hi" x8) look identical;
//   (b) the load-more append deduped against the ref only, so a
//       ref lagging state could append ids the list already held.
// The fixes: the sidebar derives the displayed preview from the
// last loaded message (same rule commitStreaming uses), dedupes
// the rendered list by id, and the load-more updater dedupes
// against its own prev. No jsdom in this suite, so — like the
// Q2 pin-save and A1 tests — these pin the mechanism in source;
// the live check verifies the behaviour (each chat once, preview
// = its last message).

const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

test("A2 item 10: the load-more append dedupes against the updater prev, not only the ref", () => {
  const start = chatLayout.indexOf("const handleLoadMoreConversations");
  assert.ok(start !== -1, "handleLoadMoreConversations must exist");
  const body = chatLayout.slice(start, start + 2000);
  assert.ok(
    body.includes("const seen = new Set(prev.map((meta) => meta.id));"),
    "the updater must build its seen-set from prev, which is the live list"
  );
  assert.ok(
    body.includes(
      "const unseen = fresh.filter((meta) => !seen.has(meta.id));"
    ),
    "the updater must drop ids prev already holds"
  );
  assert.ok(
    body.includes("return unseen.length > 0"),
    "an empty unseen page must leave the list untouched"
  );
});

test("A2 item 10: sidebarThreads dedupes by id before rendering", () => {
  const start = chatLayout.indexOf("const sidebarThreads = useMemo(");
  assert.ok(start !== -1, "sidebarThreads must exist");
  const body = chatLayout.slice(start, start + 3000);
  assert.ok(
    body.includes("const seen = new Set<string>();"),
    "the memo must track seen ids"
  );
  assert.ok(
    body.includes("if (seen.has(conversation.id)) return false;"),
    "a repeated id must be dropped from the rendered list"
  );
});

test("A2 item 10: the displayed preview comes from the last loaded message", () => {
  const start = chatLayout.indexOf("const sidebarThreads = useMemo(");
  assert.ok(start !== -1, "sidebarThreads must exist");
  const body = chatLayout.slice(start, start + 3000);
  assert.ok(
    body.includes(
      "loaded[loaded.length - 1]"
    ),
    "the derivation must read the last loaded message"
  );
  assert.ok(
    body.includes(
      "cleanPreviewText(lastMessage.content).slice(0, 120)"
    ),
    "the derived preview must use the same cleaned, 120-char rule as commitStreaming"
  );
  assert.ok(
    body.includes("derivedPreview || cleanPreviewText(conversation.preview)"),
    "an empty derived preview must fall back to the stored preview, never blank"
  );
});
