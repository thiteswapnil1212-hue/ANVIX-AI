import test from "node:test";
import assert from "node:assert/strict";

import {
  addedMessageScrollTarget,
  bottomSpacerPx,
  easeScrollToward,
  firstRenderScrollTarget,
  followScrollTarget,
  isLastRowCutOff,
  isTopAnchorReachable,
  isWithinSettleWindow,
  sendBatchScrollTarget,
  shouldShowJumpPill,
  shouldStreamFollow,
  shouldSuppressFollowReenable,
} from "./scroll-anchor.ts";

test("a just-sent user message jumps to the bottom once on send", () => {
  // A send appends the user message AND the empty assistant
  // placeholder in one batch; the send path jumps to the bottom
  // ONCE (spec case 1) instead of anchoring the prompt to the
  // top — and it is a one-off move, not an opt-in to following.
  assert.equal(
    sendBatchScrollTarget({ addedRoles: ["user", "assistant"] }),
    "bottom-once"
  );
});

test("a lone user message is a send batch: jump to the bottom once", () => {
  assert.equal(
    sendBatchScrollTarget({ addedRoles: ["user"] }),
    "bottom-once"
  );
});

test("an appended assistant reply is not a send batch", () => {
  // Anything that does not start with a user message is not a
  // send: no jump-to-bottom-once. (The send path no longer calls
  // addedMessageScrollTarget; see the test below for the
  // non-send pin it still describes.)
  assert.equal(
    sendBatchScrollTarget({ addedRoles: ["assistant"] }),
    null
  );
  assert.equal(
    sendBatchScrollTarget({ addedRoles: ["assistant", "assistant"] }),
    null
  );
  assert.equal(sendBatchScrollTarget({ addedRoles: [] }), null);
});

test("an appended assistant reply still targets the bottom (non-send pin)", () => {
  // The layout effect's target for a lone appended assistant
  // message is unchanged: the last row goes to the bottom. What
  // changed in the stay-up pass is WHEN the view gets there while
  // streaming — never on its own, only after the reader opts into
  // following via the pill or a manual scroll to the bottom (see
  // shouldStreamFollow below). P2 note: the SEND path no longer
  // calls this helper (a send jumps to the bottom once via
  // sendBatchScrollTarget); this helper stays for the non-send
  // appends it still describes.
  assert.deepEqual(
    addedMessageScrollTarget({
      addedRoles: ["assistant"],
      addedStartIndex: 5,
      autoScroll: true,
    }),
    { align: "end", index: 5 }
  );

  assert.deepEqual(
    addedMessageScrollTarget({
      addedRoles: ["assistant", "assistant"],
      addedStartIndex: 5,
      autoScroll: true,
    }),
    { align: "end", index: 6 }
  );
});

test("no yank when the reader scrolled away", () => {
  assert.equal(
    addedMessageScrollTarget({
      addedRoles: ["user", "assistant"],
      addedStartIndex: 4,
      autoScroll: false,
    }),
    null
  );

  assert.equal(
    addedMessageScrollTarget({
      addedRoles: ["assistant"],
      addedStartIndex: 5,
      autoScroll: false,
    }),
    null
  );
});

test("no scroll target when nothing was added (send path no longer calls this helper)", () => {
  assert.equal(
    addedMessageScrollTarget({
      addedRoles: [],
      addedStartIndex: 4,
      autoScroll: true,
    }),
    null
  );
});

test("bottom spacer leaves room for the prompt to reach the top", () => {
  // Desktop list (~792px tall at a 998px viewport): spacer is the
  // viewport minus the reserve.
  assert.equal(bottomSpacerPx(792), 552);
  // The user's ~700px laptop leaves a ~438px list.
  assert.equal(bottomSpacerPx(438), 198);
  // A viewport shorter than the reserve needs no spacer.
  assert.equal(bottomSpacerPx(200), 0);
  assert.equal(bottomSpacerPx(0), 0);
});

test("round-5 live failure: no spacer, the prompt cannot top-anchor", () => {
  // The live re-check (1919x998, 5-message conversation): the tail
  // below a just-sent prompt is the prompt bubble + the empty
  // assistant placeholder + the typing indicator (~260px) plus the
  // 48px bottom padding — far short of the 792px viewport, so the
  // wanted offset exceeded the maximum by ~480px and the prompt
  // sat mid-screen instead of at the top.
  assert.equal(
    isTopAnchorReachable({
      clientHeightPx: 792,
      spacerPx: 0,
      tailBelowRowPx: 260,
      bottomPadPx: 48,
    }),
    false
  );
});

test("with the spacer, the same prompt top-anchors", () => {
  assert.equal(
    isTopAnchorReachable({
      clientHeightPx: 792,
      spacerPx: bottomSpacerPx(792),
      tailBelowRowPx: 260,
      bottomPadPx: 48,
    }),
    true
  );

  // The short laptop screen too.
  assert.equal(
    isTopAnchorReachable({
      clientHeightPx: 438,
      spacerPx: bottomSpacerPx(438),
      tailBelowRowPx: 260,
      bottomPadPx: 48,
    }),
    true
  );
});

test("a tail with no typing row may still fall just short", () => {
  // If the typing indicator is not showing (tail = prompt +
  // placeholder only, ~136px), the anchor lands as high as the
  // geometry allows — ~56px below the top on desktop — instead of
  // exactly at it. Documented, not hidden: once the reply streams,
  // the pin takes over only when the reply is actually cut off
  // below the viewport (see isLastRowCutOff); a short reply stays
  // put under its top-anchored prompt.
  assert.equal(
    isTopAnchorReachable({
      clientHeightPx: 792,
      spacerPx: bottomSpacerPx(792),
      tailBelowRowPx: 136,
      bottomPadPx: 48,
    }),
    false
  );
});

// The gate for the streaming pin (round 7). Numbers are the live
// desktop geometry: 792px list, 48px top padding, 552px bottom
// spacer, and an overflowing conversation with 3000px of rows above
// the just-sent prompt (scrollTop 3036 after the anchor's 12px
// clearance nudge).
test("round-6 live failure: a thinking-phase flush does not yank the anchor", () => {
  // While "Thinking" the tail below the prompt is the empty
  // assistant placeholder + typing indicator (~140px). The old
  // code pinned unconditionally on every 100 ms snapshot flush, so
  // the anchor survived ~100 ms and the live check saw the prompt
  // at y≈515–575 instead of ~y129. The gate sees the last row
  // fully visible and stays out of the way.
  assert.equal(
    isLastRowCutOff({
      totalSizePx: 3000 + 60 + 60 + 80 + 552,
      paddingEndPx: 552,
      topPadPx: 48,
      scrollTopPx: 3036,
      clientHeightPx: 792,
    }),
    false
  );
});

test("a short reply stays put under its top-anchored prompt", () => {
  // First chunk in: the typing row is gone, the assistant row is
  // ~120px tall. Still fully visible — no pin, the prompt stays
  // at the top with the short reply below it.
  assert.equal(
    isLastRowCutOff({
      totalSizePx: 3000 + 60 + 120 + 552,
      paddingEndPx: 552,
      topPadPx: 48,
      scrollTopPx: 3036,
      clientHeightPx: 792,
    }),
    false
  );
});

test("a reply that grows past the viewport still pins to the bottom", () => {
  // The assistant row is now ~1200px tall, so its end sits below
  // the viewport bottom — the pin fires and the newest text stays
  // visible, exactly as before.
  assert.equal(
    isLastRowCutOff({
      totalSizePx: 3000 + 60 + 1200 + 552,
      paddingEndPx: 552,
      topPadPx: 48,
      scrollTopPx: 3036,
      clientHeightPx: 792,
    }),
    true
  );
});

test("a last row exactly at the viewport bottom does not pin", () => {
  // Boundary: nothing is cut off, so no scroll is needed.
  assert.equal(
    isLastRowCutOff({
      totalSizePx: 4332,
      paddingEndPx: 552,
      topPadPx: 48,
      scrollTopPx: 3036,
      clientHeightPx: 792,
    }),
    false
  );
});

// The streaming follow (ChatGPT-style pass): the loop eases toward
// followScrollTarget instead of jumping to the bottom per flush.

test("a short reply needs no follow movement at all", () => {
  // Fresh short conversation: the whole list is 600px tall in a
  // 792px viewport, so the last row's end sits inside the viewport
  // and the follow target is 0 — following must not move the view.
  assert.equal(
    followScrollTarget({
      totalSizePx: 600,
      paddingEndPx: 552,
      topPadPx: 48,
      clientHeightPx: 792,
    }),
    0
  );
});

test("a long reply's follow target puts its end at the viewport bottom", () => {
  // Same live desktop geometry as the cut-off test above: the
  // assistant row is ~1200px tall, so its end is at
  // 48 + 4812 - 552 = 4308 and the target is 4308 - 792 = 3516.
  assert.equal(
    followScrollTarget({
      totalSizePx: 3000 + 60 + 1200 + 552,
      paddingEndPx: 552,
      topPadPx: 48,
      clientHeightPx: 792,
    }),
    3516
  );
});

test("easeScrollToward moves a fraction toward the target, never past it", () => {
  // Default factor 0.35: a 1000px gap closes by 350px per frame.
  assert.equal(easeScrollToward({ currentPx: 0, targetPx: 1000 }), 350);
  // Scrolling up eases the same way.
  assert.equal(easeScrollToward({ currentPx: 1000, targetPx: 0 }), 650);
  // An explicit factor is honoured.
  assert.equal(
    easeScrollToward({ currentPx: 0, targetPx: 100, factor: 0.9 }),
    90
  );
  // Within 1px it snaps, so the loop settles exactly on the target.
  assert.equal(
    easeScrollToward({ currentPx: 999.5, targetPx: 1000 }),
    1000
  );
  assert.equal(easeScrollToward({ currentPx: 0.5, targetPx: 0 }), 0);
});

test("easeScrollToward converges on the target over frames", () => {
  // A Groq burst moves the target ~200px per 100 ms flush; the
  // loop runs at ~60 fps, so the view must catch up within a few
  // frames and then sit exactly on the target.
  let position = 0;
  for (let frame = 0; frame < 30; frame++) {
    position = easeScrollToward({ currentPx: position, targetPx: 1000 });
  }
  assert.equal(position, 1000);
});

// The post-stream settle window: the follow loop keeps running
// briefly after the stream ends so the view glides back down once
// the markdown swap lands (see STREAM_SETTLE_MS).

test("the settle window is open just after a stream ends", () => {
  assert.equal(
    isWithinSettleWindow({
      streamEndAtMs: 10000,
      nowMs: 10001,
      windowMs: 3000,
    }),
    true
  );
  assert.equal(
    isWithinSettleWindow({
      streamEndAtMs: 10000,
      nowMs: 12999,
      windowMs: 3000,
    }),
    true
  );
});

test("the settle window closes after its length", () => {
  assert.equal(
    isWithinSettleWindow({
      streamEndAtMs: 10000,
      nowMs: 13000,
      windowMs: 3000,
    }),
    false
  );
  assert.equal(
    isWithinSettleWindow({
      streamEndAtMs: 10000,
      nowMs: 20000,
      windowMs: 3000,
    }),
    false
  );
});

test("no settle window before any stream has ended", () => {
  assert.equal(
    isWithinSettleWindow({ streamEndAtMs: 0, nowMs: 10000 }),
    false
  );
});

// The post-stream yank gate (P2, 2026-12-01 — audit #10, spec
// case 3): the stream-end markdown swap collapses the row and the
// view clamps to the bottom, which reads as "near the bottom".
// That reading must NOT re-enable following unless the reader
// actually scrolled after the stream ended.

test("yank gate: inside the window with no gesture since stream end -> suppress", () => {
  // Stream ended 1 s ago; the reader's last gesture was BEFORE
  // the stream ended (an old scroll-up), or never — the clamp is
  // the collapse, not the reader returning.
  assert.equal(
    shouldSuppressFollowReenable({
      streamEndAtMs: 10000,
      lastGestureAtMs: 9000,
      nowMs: 11000,
    }),
    true
  );
  assert.equal(
    shouldSuppressFollowReenable({
      streamEndAtMs: 10000,
      lastGestureAtMs: 0,
      nowMs: 11000,
    }),
    true
  );
  // A gesture exactly at the stream-end instant counts as before
  // it (<=), not after.
  assert.equal(
    shouldSuppressFollowReenable({
      streamEndAtMs: 10000,
      lastGestureAtMs: 10000,
      nowMs: 11000,
    }),
    true
  );
});

test("yank gate: a gesture after stream end -> do not suppress", () => {
  // The reader scrolled (wheel, touch drag, scrollbar drag,
  // arrow key) after the stream ended — that IS the reader
  // returning to the bottom, so following re-enables.
  assert.equal(
    shouldSuppressFollowReenable({
      streamEndAtMs: 10000,
      lastGestureAtMs: 10500,
      nowMs: 11000,
    }),
    false
  );
});

test("yank gate: outside the window -> do not suppress", () => {
  // 3 s after the stream ended the window is closed; the clamp
  // is long past, so a near-bottom reading is the reader's own
  // position again.
  assert.equal(
    shouldSuppressFollowReenable({
      streamEndAtMs: 10000,
      lastGestureAtMs: 0,
      nowMs: 13000,
    }),
    false
  );
  assert.equal(
    shouldSuppressFollowReenable({
      streamEndAtMs: 10000,
      lastGestureAtMs: 9000,
      nowMs: 20000,
    }),
    false
  );
});

test("yank gate: no stream ever ended -> do not suppress", () => {
  assert.equal(
    shouldSuppressFollowReenable({
      streamEndAtMs: 0,
      lastGestureAtMs: 0,
      nowMs: 10000,
    }),
    false
  );
});

// The stay-up policy (2026-11-29): the view NEVER follows a
// stream unless the reader opted into following for that stream
// (pill tap or manual scroll to the bottom). The send anchor, the
// programmatic-scroll guard, and the loop itself never opt in.

test("stay-up: a plain stream never follows", () => {
  // Streaming, but the reader never opted in — no follow.
  assert.equal(
    shouldStreamFollow({
      followingEnabled: false,
      isStreaming: true,
      streamEndAtMs: 0,
      nowMs: 10000,
    }),
    false
  );
  // Not streaming either (fresh page, no stream yet) — no follow.
  assert.equal(
    shouldStreamFollow({
      followingEnabled: false,
      isStreaming: false,
      streamEndAtMs: 0,
      nowMs: 10000,
    }),
    false
  );
});

test("stay-up: no settle loop after a plain stream ends", () => {
  // The stream ended 1 s ago — inside the settle window — but
  // following was never opted into, so nothing glides the view
  // down after the stream-end markdown swap. The view stays
  // where the reader left it.
  assert.equal(
    shouldStreamFollow({
      followingEnabled: false,
      isStreaming: false,
      streamEndAtMs: 10000,
      nowMs: 11000,
    }),
    false
  );
});

test("stay-up: an opted-in stream follows for the rest of it", () => {
  assert.equal(
    shouldStreamFollow({
      followingEnabled: true,
      isStreaming: true,
      streamEndAtMs: 0,
      nowMs: 10000,
    }),
    true
  );
});

test("stay-up: an opted-in view still settles after the stream ends", () => {
  // Pill tapped mid-stream, stream ended 1 s ago: the settle
  // window is open, so the loop runs and glides the view back
  // down once the markdown lands.
  assert.equal(
    shouldStreamFollow({
      followingEnabled: true,
      isStreaming: false,
      streamEndAtMs: 10000,
      nowMs: 11000,
    }),
    true
  );
  // After the window closes the loop stops by itself.
  assert.equal(
    shouldStreamFollow({
      followingEnabled: true,
      isStreaming: false,
      streamEndAtMs: 10000,
      nowMs: 13000,
    }),
    false
  );
});

test("stay-up: the pill appears exactly when the reply overflows and following is off", () => {
  // Long reply, view staying put — the pill is the way down.
  assert.equal(
    shouldShowJumpPill({ followingEnabled: false, lastRowCutOff: true }),
    true
  );
  // While following, the view already tracks the end — no pill.
  assert.equal(
    shouldShowJumpPill({ followingEnabled: true, lastRowCutOff: true }),
    false
  );
  // Short reply, fully visible — no pill and no movement.
  assert.equal(
    shouldShowJumpPill({ followingEnabled: false, lastRowCutOff: false }),
    false
  );
  assert.equal(
    shouldShowJumpPill({ followingEnabled: true, lastRowCutOff: false }),
    false
  );
});

test("first-message fix: a mount mid-send jumps to the bottom once, never anchors the prompt", () => {
  // The first send in a fresh chat: ChatLayout mounts the list
  // only once messages exist, so the send batch (prompt + empty
  // assistant placeholder) is already here with a live stream.
  // P2: the mount jumps to the bottom ONCE (spec case 6), same
  // as a send — following stays off, so the view does not chase
  // the first stream. The old branch anchored the prompt to the
  // top; the layout effect splits "bottom" on isTyping (jump
  // once while streaming, plain scroll-to-bottom for history).
  assert.equal(
    firstRenderScrollTarget({
      roles: ["user", "assistant"],
      isStreaming: true,
    }),
    "bottom"
  );
  assert.equal(
    firstRenderScrollTarget({ roles: ["user"], isStreaming: true }),
    "bottom"
  );
});

test("first-message fix: a mount mid-stream starting with an assistant message scrolls nowhere", () => {
  // No prompt to anchor — the pill watcher shows the way down
  // once the reply outgrows the viewport.
  assert.equal(
    firstRenderScrollTarget({ roles: ["assistant"], isStreaming: true }),
    null
  );
});

test("first-message fix: opening history still lands at the bottom", () => {
  assert.equal(
    firstRenderScrollTarget({
      roles: ["user", "assistant", "user", "assistant"],
      isStreaming: false,
    }),
    "bottom"
  );
});

test("first-message fix: no messages and no stream scrolls nowhere", () => {
  assert.equal(
    firstRenderScrollTarget({ roles: [], isStreaming: false }),
    null
  );
});

test("first-message fix: a lone typing indicator still lands at the bottom", () => {
  assert.equal(
    firstRenderScrollTarget({ roles: [], isStreaming: true }),
    "bottom"
  );
});

// First-message PILL fix (2026-11-29): the pill watcher must be
// re-run with the total AFTER the stream-end markdown swap lands,
// not only with the total at the stream-end commit. Diagnosed
// live (Deep, first message) and reproduced in the harness
// (probe-diagnose.js — pill never appears pre-fix): at the
// commit, the assistant bubble shows the MarkdownContent loading
// skeleton (~166px), so the virtualizer total is 923 and the last
// row is NOT cut off; when the markdown lands the row grows to
// ~1,039px and the total becomes 1,796 — cut off by 284px — but
// messages / isTyping / totalCount are all unchanged by then, so
// the old watcher (deps: messages, isTyping, totalCount) never
// re-ran and the pill never appeared. These numbers pin the
// boundary the fix turns on: the watcher must judge the row with
// the 1,796 total. The behavioural regression proof is the
// browser probe (fresh + deep shape), which fails pre-fix and
// passes post-fix; this suite has no component-test infra
// (node --test, no jsdom), so the dep change itself is covered
// there, not here.
test("first-message pill fix: the skeleton total is not cut off, the markdown total is", () => {
  // Harness geometry: 900px list, 48px top padding, 660px bottom
  // spacer (900 - 240 reserve), view at the top.
  const geometry = {
    paddingEndPx: 660,
    topPadPx: 48,
    scrollTopPx: 0,
    clientHeightPx: 900,
  };
  // Stream-end commit: skeleton row, total 923 — last row ends at
  // 48 + 923 - 660 = 311, inside the viewport. No pill, correctly.
  assert.equal(
    isLastRowCutOff({ totalSizePx: 923, ...geometry }),
    false
  );
  assert.equal(
    shouldShowJumpPill({ followingEnabled: false, lastRowCutOff: false }),
    false
  );
  // Markdown landed: row ~1,039px, total 1,796 — last row ends at
  // 48 + 1,796 - 660 = 1,184, 284px past the viewport bottom.
  // The pill must appear (following still off).
  assert.equal(
    isLastRowCutOff({ totalSizePx: 1796, ...geometry }),
    true
  );
  assert.equal(
    shouldShowJumpPill({ followingEnabled: false, lastRowCutOff: true }),
    true
  );
});
