import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// I3: the follow-up chips persist on the message object now
// (migration 0036), so the A5 item-28 session-only copy is false
// and must be gone — no render site may tell the user a reload
// drops the suggestions. The old test pinned the copy's presence;
// this pins its absence. No jsdom in this suite, so — like the
// other source-pin tests — these pin the copy in source; the live
// check verifies it renders (request follow-ups, reload, chips
// still there, no session-only caption).
const chips = readFileSync(
  new URL("./FollowUpChips.tsx", import.meta.url),
  "utf8"
);

test("I3: the session-only copy is gone from FollowUpChips", () => {
  assert.ok(
    !chips.includes(
      "Suggestions are for this session only — they don't carry over after a reload."
    ),
    "the session-only copy must not appear anywhere in the component"
  );
  assert.ok(
    !chips.includes("SESSION_ONLY_COPY"),
    "the SESSION_ONLY_COPY constant must be removed, not just unrendered"
  );
});

test("I3: FollowUpChips still documents persistence, not session-only", () => {
  assert.ok(
    chips.includes("Persisted"),
    "the header comment must say the chips persist"
  );
  assert.ok(
    chips.includes("followUps"),
    "the component must still take the followUps prop"
  );
  // The button text itself is unchanged.
  assert.ok(
    chips.includes("Suggest follow-ups"),
    "the request button must still read 'Suggest follow-ups'"
  );
});
