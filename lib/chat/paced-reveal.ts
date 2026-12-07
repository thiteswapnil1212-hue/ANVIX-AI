/**
 * Paced reveal for the streamed answer (streaming-instant-paced
 * lane, 2026-11-28).
 *
 * The user asked for ChatGPT-style delivery: the reply should start
 * immediately and flow slowly and steadily, not dump whole. The
 * model is the burst: Groq Deep dumps a whole answer in 1–2 s
 * (live 2026-11-28: 1,237 chars in ~1.1 s after 5.5 s of silence).
 * The client cannot slow the network — and must not: the streamed
 * text still arrives in full into the ref, and the commit at stream
 * end still writes the whole answer at once. Only the RENDERING is
 * paced: each 100 ms flush tick reveals more chars of the arrived
 * text, so the visible answer eases toward the stream at a steady
 * rate.
 *
 * Rate: 600 chars/s (60 chars per 100 ms tick) ≈ 100 words/s — the
 * top of ChatGPT's visible streaming range. Raised from 300 chars/s
 * (pacer-600 lane, 2026-12-05) per the ranked speed plan: at 300
 * chars/s a 1,237-char Groq burst took ~4 s to become fully visible
 * after arriving in ~1 s; at 600 chars/s it takes ~2 s. A slow
 * stream is unaffected (the display tracks arrival with at most a
 * tick of lag); only a burst is throttled, and the lag is bounded
 * by the stream's remaining lifetime because the commit flushes the
 * full answer the moment the stream ends.
 *
 * Timestamp-based (A6 item 42, 2026-12-06): the reveal is based on
 * wall-clock elapsed time since the previous tick (rate × elapsed),
 * not on tick count. In a hidden tab setInterval throttles to
 * ~1/s, so a fixed 60 chars/tick stalled the reveal to ~60 chars/s;
 * with elapsed time the same throttled tick reveals ~600 chars and
 * the display keeps pace at 600 chars/s. Callers pass `elapsedMs`
 * (measured with Date.now() around the tick); omitting it keeps
 * the old one-tick behaviour.
 */

export const PACED_REVEAL_CHARS_PER_TICK = 60;

export const PACED_REVEAL_CHARS_PER_SECOND = 600;

/**
 * Advance the displayed text toward the arrived text. Pure: the
 * flush interval calls it with the ref's arrived `content` and the
 * previous displayed text.
 *
 * `elapsedMs` is the wall-clock time since the previous flush tick.
 * When given, the revealed amount is rate × elapsed
 * (floor(elapsedMs / 1000 * charsPerSecond)); when omitted, exactly
 * one tick's worth (`charsPerTick`). A throttled tick therefore
 * catches up instead of stalling, and a normal 100 ms tick reveals
 * exactly one tick's worth either way.
 *
 * Invariants: displayed never exceeds arrived; displayed is always
 * a prefix of arrived (content only ever appends — if it is not,
 * restart from the full arrived text).
 */
export function advanceDisplayedContent(args: {
  arrived: string;
  displayed: string;
  charsPerTick?: number;
  charsPerSecond?: number;
  elapsedMs?: number;
}): string {
  const { arrived, displayed } = args;
  const charsPerTick =
    args.charsPerTick ?? PACED_REVEAL_CHARS_PER_TICK;
  if (displayed.length >= arrived.length) return arrived;
  if (!arrived.startsWith(displayed)) return arrived;
  const charsToReveal =
    args.elapsedMs === undefined
      ? charsPerTick
      : Math.max(
          0,
          Math.floor(
            (args.elapsedMs / 1000) *
              (args.charsPerSecond ?? charsPerTick * 10)
          )
        );
  return arrived.slice(0, displayed.length + charsToReveal);
}
