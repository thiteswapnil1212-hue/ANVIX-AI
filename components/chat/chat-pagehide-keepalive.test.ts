import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A2 item 30: the tab-close sync flush had no keepalive — the
// pagehide handler called the supabase-js sync, whose fetches die
// with the tab, so a tab closed inside the ~900 ms debounce could
// lose the write. The fix tries the keepalive REST path first on
// a tab-close flush and falls back to the normal sync on any
// failure. No jsdom in this suite, so — like the Q2 pin-save and
// A1 tests — these pin the wiring in source; the live check
// verifies the behaviour (send, close the tab inside the debounce
// window, reopen — the message is still there).

const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

test("A2 item 30: flushCloudSync takes a keepalive option", () => {
  assert.ok(
    chatLayout.includes("options?: { keepalive?: boolean }"),
    "flushCloudSync must accept the keepalive option"
  );
});

test("A2 item 30: the keepalive path runs first and the normal sync is the fallback", () => {
  const start = chatLayout.indexOf("const flushCloudSyncOnce = useCallback(");
  assert.ok(start !== -1, "flushCloudSync must exist");
  const body = chatLayout.slice(start, start + 10000);
  const keepaliveAt = body.indexOf("sendConversationKeepalive(");
  assert.ok(keepaliveAt !== -1, "the flush must try the keepalive path");
  const fallbackAt = body.indexOf("const detailed = await syncNormal();");
  assert.ok(fallbackAt !== -1, "a failed keepalive must fall through to the normal sync");
  assert.ok(
    keepaliveAt < fallbackAt,
    "the keepalive attempt must come before the normal-sync fallback"
  );
});

test("A2 item 30: the tab-close flush passes keepalive:true", () => {
  const start = chatLayout.indexOf('window.addEventListener("pagehide", flush);');
  assert.ok(start !== -1, "the pagehide flush must exist");
  const before = chatLayout.slice(Math.max(0, start - 1500), start);
  assert.ok(
    before.includes("{ keepalive: true }"),
    "the pagehide/visibility flush must request the keepalive path"
  );
});

test("A2 item 30: the debounced effect and the pin toggle keep the normal path", () => {
  // The debounced sync must not pay the keepalive cost on every
  // keystroke — only the tab-close flush opts in.
  const debounceAt = chatLayout.indexOf(
    "void flushCloudSync(snapshotList, snapshotMessages);"
  );
  assert.ok(debounceAt !== -1, "the debounced flush must exist");
  assert.ok(
    !chatLayout
      .slice(debounceAt, debounceAt + 120)
      .includes("keepalive"),
    "the debounced flush must not pass the keepalive option"
  );
});
