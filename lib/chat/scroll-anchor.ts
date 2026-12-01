/**
 * Where the message list should scroll when messages are appended.
 *
 * Stay-up (2026-11-29) + jump-to-bottom-once (2026-12-01, P2): when
 * the reader sends a prompt, the view jumps to the bottom ONCE —
 * the send is a one-off move, NOT an opt-in to following — and
 * then STAYS PUT while the reply grows. It never follows the
 * stream down on its own: following is opt-in only (the "Jump
 * to latest" pill, or a manual scroll back to the bottom). The
 * streaming follow loop below still exists, but it only runs while
 * following was opted into (see shouldStreamFollow).
 *
 * The caller passes the roles of the messages appended since the
 * last render, in order, starting at `addedStartIndex`. A send
 * appends the user message AND the empty assistant placeholder in
 * one batch, so the first added role — not the last message — is
 * what decides whether the batch is a send (see
 * sendBatchScrollTarget).
 *
 * Returns null when nothing should scroll: the reader scrolled away
 * (autoScroll off — the caller counts it as unread instead), or
 * nothing was added.
 */
export type AddedMessageScrollTarget = {
  align: "start" | "end";
  index: number;
};

/**
 * Whether an appended batch is a send: the first added role is
 * "user". A send appends the user message AND the empty assistant
 * placeholder in one batch, so the first added role — not the last
 * message — is what decides it.
 *
 * Returns "bottom-once" for a send batch (the layout effect jumps
 * to the bottom once, unconditionally — spec cases 1, 2, 6), or
 * null for anything else (assistant-only appends, or nothing
 * added).
 */
export function sendBatchScrollTarget(args: {
  addedRoles: Array<"assistant" | "user">;
}): "bottom-once" | null {
  return args.addedRoles[0] === "user" ? "bottom-once" : null;
}

/**
 * The scroll target for an appended batch. NOTE (P2, 2026-12-01):
 * the send path no longer calls this — a send jumps to the bottom
 * once via sendBatchScrollTarget instead of anchoring the prompt
 * to the top. The helper stays, with its tests, pinning the
 * non-send geometry: assistant-only appends target the last row
 * at the bottom, and a lone user role still resolves to a start
 * anchor here.
 */

export function addedMessageScrollTarget(args: {
  addedRoles: Array<"assistant" | "user">;
  addedStartIndex: number;
  autoScroll: boolean;
}): AddedMessageScrollTarget | null {
  if (!args.autoScroll || args.addedRoles.length === 0) {
    return null;
  }

  if (args.addedRoles[0] === "user") {
    return { align: "start", index: args.addedStartIndex };
  }

  return {
    align: "end",
    index: args.addedStartIndex + args.addedRoles.length - 1,
  };
}

/**
 * Room the list needs below its last row so a just-sent prompt can
 * actually reach the top — the round-5 anchor failed live for
 * purely geometric reasons, and this is the fix.
 *
 * TanStack Virtual's scrollToIndex(align: "start") clamps to
 * maxScrollOffset = scrollHeight - clientHeight. At send time the
 * tail below the prompt (empty assistant placeholder + typing
 * indicator + bottom padding, ~260px) is far shorter than the
 * viewport (~790px on desktop), so the wanted offset exceeded the
 * maximum by ~480px and the view just sat at the bottom — the live
 * check saw the prompt at y≈580–640 instead of at the top. The
 * only way to raise the maximum is scrollable room below the last
 * row, so the virtualizer gets `paddingEnd` of this size: it grows
 * the scrollable area without adding rows, and its own last-row
 * "end" alignment subtracts paddingEnd again, so scroll-to-bottom
 * still lands the last row at the viewport bottom.
 *
 * The reserve is what the tail is assumed NOT to cover: the spacer
 * is clientHeight - reserve, so the anchor is reachable whenever
 * the real tail below the prompt is at least reserve - bottomPad
 * (~192px). A one-line prompt's tail is ~260px, so 240 leaves
 * margin; a much longer prompt only makes the tail bigger.
 */
export const BOTTOM_SPACER_RESERVE_PX = 240;

export function bottomSpacerPx(clientHeightPx: number): number {
  return Math.max(0, clientHeightPx - BOTTOM_SPACER_RESERVE_PX);
}

/**
 * Whether the streaming pin should fire: the last row is actually
 * cut off below the viewport.
 *
 * Round-6 live failure (why the anchor still did not hold): the pin
 * effect re-runs on every 100 ms streaming-snapshot flush — the
 * flush timer fires from send until commit and calls
 * setStreamingSnapshot with a fresh object every time, even while
 * the reply is still thinking and nothing changed. That recomputes
 * ChatLayout's `messages` memo, so the pin effect's `messages` dep
 * changes and it scrolls the last row to the bottom ~100 ms after
 * the anchor lands, and keeps it pinned through the whole thinking
 * phase. The round-5 skip-once flag only guards the single send
 * commit, so it never sees the flushes coming.
 *
 * The pin's real job used to be keeping the newest text visible,
 * which only needs a scroll when the last row's end sits below the
 * viewport bottom. Stay-up (2026-11-29) reverses the default: the
 * view never moves on its own while streaming, and this gate now
 * decides when the "Jump to latest" pill appears instead — while
 * thinking, or while a short reply streams below its top-anchored
 * prompt, the last row is fully visible and no pill shows; the
 * moment the reply grows past the viewport bottom, the pill
 * appears (and, only if the reader opted into following via the
 * pill or a manual scroll to the bottom, the follow loop takes
 * over exactly as before).
 *
 * The last row's end in scroll-container coordinates is the list's
 * top padding plus the virtualizer's total size minus the bottom
 * spacer (getTotalSize includes paddingEnd; the spacer is invisible
 * room, not a row). scrollMargin is 0 (default, never set).
 */
export function isLastRowCutOff(args: {
  /** rowVirtualizer.getTotalSize() — rows + bottom spacer. */
  totalSizePx: number;
  /** The bottom spacer fed to the virtualizer as paddingEnd. */
  paddingEndPx: number;
  /** The list's top padding (48px from sm, 40px below). */
  topPadPx: number;
  scrollTopPx: number;
  clientHeightPx: number;
}): boolean {
  const lastRowEndPx =
    args.topPadPx + args.totalSizePx - args.paddingEndPx;
  return lastRowEndPx > args.scrollTopPx + args.clientHeightPx;
}
/**
 * Follow target while streaming: the scrollTop that puts the last
 * row's end exactly at the viewport bottom — the position the
 * streaming follow eases toward each frame. Only used while
 * following was opted into (see shouldStreamFollow); on its own it
 * never moves the view.
 *
 * Same geometry as isLastRowCutOff: the last row's end in
 * scroll-container coordinates is the list's top padding plus the
 * virtualizer's total size minus the bottom spacer. Clamped at 0:
 * a short reply that fits entirely in the viewport needs no scroll
 * at all, so following it must not move the view.
 */
export function followScrollTarget(args: {
  /** rowVirtualizer.getTotalSize() — rows + bottom spacer. */
  totalSizePx: number;
  /** The bottom spacer fed to the virtualizer as paddingEnd. */
  paddingEndPx: number;
  /** The list's top padding (48px from sm, 40px below). */
  topPadPx: number;
  clientHeightPx: number;
}): number {
  const lastRowEndPx =
    args.topPadPx + args.totalSizePx - args.paddingEndPx;
  return Math.max(0, lastRowEndPx - args.clientHeightPx);
}

/**
 * How much of the remaining distance the streaming follow covers
 * per animation frame. At 60 fps, 0.35 closes ~92% of a jump in
 * 100 ms — the view glides down as the reply grows instead of
 * teleporting to the bottom on every 100 ms snapshot flush, and it
 * still keeps up with a Groq burst (a whole paragraph per flush).
 */
export const STREAM_FOLLOW_EASE = 0.35;

/** Snap to the target inside this distance so the loop settles. */
export const STREAM_FOLLOW_SNAP_PX = 1;

/**
 * One easing step of the streaming follow: move a fraction of the
 * remaining distance toward the target, snapping when close so the
 * loop settles exactly on the target instead of easing forever.
 * Never overshoots in either direction.
 */
export function easeScrollToward(args: {
  currentPx: number;
  targetPx: number;
  factor?: number;
}): number {
  const factor = args.factor ?? STREAM_FOLLOW_EASE;
  const next = args.currentPx + (args.targetPx - args.currentPx) * factor;
  return Math.abs(args.targetPx - next) <= STREAM_FOLLOW_SNAP_PX
    ? args.targetPx
    : next;
}

/**
 * How far the scroll position must move UP between two scroll events
 * to count as the reader scrolling away, rather than rounding in
 * the browser's scroll offsets. Programmatic scrolls in this list
 * only ever move the view down, so an up-move past this tolerance
 * — while the reader is not near the bottom — is always the reader.
 */
export const SCROLL_GESTURE_TOLERANCE_PX = 2;

/**
 * How long the streaming follow loop keeps running after a stream
 * ends, so the view settles back on the answer's end — but ONLY
 * when following was opted into during that stream (pill tap or
 * manual scroll to the bottom). With stay-up the default stream
 * never follows, so there is no settle loop to run: after the
 * stream ends the view stays where the reader left it. When the
 * reader did opt in, the window covers the same ~300 ms markdown
 * collapse as before: at stream end the bubble swaps plain text
 * for full markdown; the markdown chunk loads lazily, so its
 * loading skeleton flashes first and the row collapses — the view
 * clamps to the top, and nothing would scroll it back. The loop
 * idles through that flash (the short row is not cut off) and
 * eases the view back down the moment the markdown lands and the
 * row is cut off again. Long enough to cover a cold chunk load,
 * short enough that the loop is gone well before the reader's
 * next send.
 */
export const STREAM_SETTLE_MS = 3000;

/**
 * Whether the post-stream settle window is still open: a stream
 * ended at `streamEndAtMs` and fewer than `windowMs` have passed.
 * Never true before any stream has ended (streamEndAtMs 0).
 */
export function isWithinSettleWindow(args: {
  streamEndAtMs: number;
  nowMs: number;
  windowMs?: number;
}): boolean {
  const windowMs = args.windowMs ?? STREAM_SETTLE_MS;
  return (
    args.streamEndAtMs > 0 && args.nowMs - args.streamEndAtMs < windowMs
  );
}

/**
 * Whether the post-stream near-bottom re-enable must be
 * suppressed (P2, 2026-12-01 — audit #10, spec case 3: no yank).
 *
 * At stream end the bubble swaps plain text for full markdown;
 * the markdown chunk's loading skeleton flashes first and the
 * row collapses, so the view clamps to the bottom and the scroll
 * event reads as "near the bottom". That reading is the collapse,
 * not the reader returning — unless the reader actually scrolled
 * (wheel, touch drag, scrollbar drag, arrow key) AFTER the
 * stream ended, which re-enables following. So: suppress while
 * the settle window is open AND no gesture has been recorded
 * since the stream ended. A gesture exactly at the stream-end
 * instant counts as before it (<=), not after.
 *
 * Known limitation (documented, not a blocker): scrollbar-drag
 * and arrow-key scrolls to the bottom during the window are not
 * recorded as gestures, so a reader who drags the scrollbar to
 * the bottom within 3 s of stream end will not re-enable
 * following until the next scroll event after the window.
 */
export function shouldSuppressFollowReenable(args: {
  streamEndAtMs: number;
  lastGestureAtMs: number;
  nowMs: number;
  windowMs?: number;
}): boolean {
  return (
    isWithinSettleWindow({
      streamEndAtMs: args.streamEndAtMs,
      nowMs: args.nowMs,
      windowMs: args.windowMs,
    }) && args.lastGestureAtMs <= args.streamEndAtMs
  );
}

/**
 * Whether the streaming follow loop may run right now — the
 * stay-up policy in one place.
 *
 * Following is opt-in ONLY: the reader tapped "Jump to latest" or
 * scrolled back to the bottom by hand. The send anchor, the
 * programmatic-scroll guard, and the streaming loop itself never
 * opt the view in, so a plain stream never follows: the view
 * stays put while the answer grows below it. Once opted in, the
 * loop runs for the rest of that stream, plus the post-stream
 * settle window (so an opted-in view still glides back down
 * after the stream-end markdown swap); after the window closes
 * it stops by itself.
 */
export function shouldStreamFollow(args: {
  /** Opted in via the pill or a manual scroll to the bottom. */
  followingEnabled: boolean;
  /** A stream is currently running. */
  isStreaming: boolean;
  /** When the last stream ended (0 = none yet). */
  streamEndAtMs: number;
  nowMs: number;
  windowMs?: number;
}): boolean {
  if (!args.followingEnabled) return false;
  if (args.isStreaming) return true;
  return isWithinSettleWindow({
    streamEndAtMs: args.streamEndAtMs,
    nowMs: args.nowMs,
    windowMs: args.windowMs,
  });
}

/**
 * Whether the "Jump to latest" pill should be shown because the
 * growing reply extends below the viewport. The pill is the
 * stay-up escape hatch: the view never moves on its own, so when
 * the reply outgrows the viewport and the reader has NOT opted
 * into following, the pill appears and tapping it jumps to the
 * latest and opts following back in. While following, the view
 * already tracks the end, so no pill. A short reply that fits
 * entirely in the viewport needs no pill either.
 */
export function shouldShowJumpPill(args: {
  followingEnabled: boolean;
  lastRowCutOff: boolean;
}): boolean {
  return !args.followingEnabled && args.lastRowCutOff;
}
/**
 * What the list should do on its very first render — the
 * first-message fix (2026-11-29), reworked for jump-to-bottom-
 * once (P2, 2026-12-01).
 *
 * ChatLayout renders the empty state instead of this list while
 * `messages.length === 0 && !isTyping`, so on the first send in a
 * fresh chat the list mounts for the first time WITH messages
 * already present (the user prompt + the empty assistant
 * placeholder). A mount that already has a live stream is a send
 * in progress: treat the mounted messages as the send batch and
 * jump to the bottom once (same as a send — spec case 6),
 * leaving following off. The old first-render branch anchored
 * the prompt (start-align) exactly like a send; the new one
 * returns "bottom" and the layout effect splits it on isTyping
 * (jump once while streaming, plain scroll-to-bottom for
 * history). A mount with history and no stream (opening a saved
 * conversation, or a page load restoring one) keeps landing at
 * the bottom.
 *
 * Returns "bottom" for a mount that lands at the bottom, or null
 * for scroll nowhere — a mount starting with an assistant
 * message has no prompt to jump from, so the pill watcher shows
 * the way down once the reply outgrows the viewport.
 */
export function firstRenderScrollTarget(args: {
  /** Roles of the messages present when the list mounts. */
  roles: Array<"assistant" | "user">;
  /** A stream is running at mount time. */
  isStreaming: boolean;
}): AddedMessageScrollTarget | "bottom" | null {
  if (args.isStreaming && args.roles.length > 0) {
    // A streaming mount with a user-first role is a send in
    // progress: jump to the bottom once, same as a send.
    return args.roles[0] === "user" ? "bottom" : null;
  }
  if (args.roles.length > 0 || args.isStreaming) {
    return "bottom";
  }
  return null;
}
export function isTopAnchorReachable(args: {
  clientHeightPx: number;
  spacerPx: number;
  tailBelowRowPx: number;
  bottomPadPx: number;
}): boolean {
  return (
    args.spacerPx + args.tailBelowRowPx + args.bottomPadPx >=
    args.clientHeightPx
  );
}
