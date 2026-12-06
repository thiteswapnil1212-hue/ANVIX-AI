import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit A5 item 28: the follow-up chips are session-only (ChatLayout
// state, never saved or synced) but the UI never said so. The copy
// must show under both the "Suggest follow-ups" button and the chips
// themselves. No jsdom in this suite, so — like the other source-pin
// tests — these pin the copy in source; the live check verifies it
// renders (request follow-ups, read the caption under the chips).
const chips = readFileSync(
  new URL("./FollowUpChips.tsx", import.meta.url),
  "utf8"
);

test("A5 item 28: the session-only copy exists and shows in both states", () => {
  assert.ok(
    chips.includes(
      "Suggestions are for this session only — they don't carry over after a reload."
    ),
    "the component must carry the session-only copy"
  );
  // Rendered in both visible branches: under the chips and under the
  // request button (loading skeletons show neither).
  const uses = chips.split("{SESSION_ONLY_COPY}").length - 1;
  assert.equal(
    uses,
    2,
    "the copy must render under the chips and under the button"
  );
});
