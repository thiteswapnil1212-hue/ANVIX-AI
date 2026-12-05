import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q2 polish: Q0 found NO bug mechanism for "New chat did nothing
// until a second click" — handleNewConversation deselects
// unconditionally, so a click while already on the empty state is
// a visual no-op by design. The polish focuses the composer so the
// click always gives visible feedback.
//
// No jsdom in this suite, so these pin the mechanism in source;
// the live check verifies the behaviour (New chat on the empty
// state → cursor in the composer on desktop, no keyboard pop on
// mobile).

const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);
const chatInput = readFileSync(
  new URL("./ChatInput.tsx", import.meta.url),
  "utf8"
);

test("Q2 polish: New chat focuses the composer", () => {
  const start = chatLayout.indexOf("const handleNewConversation");
  assert.ok(start !== -1, "handleNewConversation must exist");
  const body = chatLayout.slice(start, start + 900);
  assert.ok(
    body.includes('document.getElementById("chat-message")?.focus();'),
    "New chat must focus the composer textarea"
  );
  assert.ok(
    body.includes("setActiveConversationId(null);"),
    "the focus must not replace the unconditional deselect"
  );
});

test("Q2 polish: the focus is desktop-only and targets a stable id", () => {
  const start = chatLayout.indexOf("const handleNewConversation");
  const body = chatLayout.slice(start, start + 900);
  assert.ok(
    body.includes("window.innerWidth >= 768"),
    "mobile must be excluded — the drawer is closing and a focus would pop the keyboard"
  );
  assert.ok(
    chatInput.includes('id="chat-message"'),
    "the composer textarea must carry the stable id the focus targets"
  );
});
