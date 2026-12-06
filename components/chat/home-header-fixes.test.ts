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
