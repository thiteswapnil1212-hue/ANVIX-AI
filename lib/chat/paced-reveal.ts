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
 * paced: each 100 ms flush tick reveals at most
 * PACED_REVEAL_CHARS_PER_TICK more chars of the arrived text, so
 * the visible answer eases toward the stream at a steady rate.
 *
 * Rate: 30 chars per 100 ms tick = 300 chars/s ≈ 50 words/s — the
 * middle of ChatGPT's visible streaming range. A slow stream is
 * unaffected (the display tracks arrival with at most a tick of
 * lag); only a burst is throttled, and the lag is bounded by the
 * stream's remaining lifetime because the commit flushes the full
 * answer the moment the stream ends.
 */

export const PACED_REVEAL_CHARS_PER_TICK = 30;

/**
 * Advance the displayed text toward the arrived text by at most one
 * tick's worth. Pure: the flush interval calls it with the ref's
 * arrived `content` and the previous displayed text.
 *
 * Invariants: displayed never exceeds arrived; displayed is always
 * a prefix of arrived (content only ever appends — if it is not,
 * restart from the full arrived text).
 */
export function advanceDisplayedContent(args: {
  arrived: string;
  displayed: string;
  charsPerTick?: number;
}): string {
  const { arrived, displayed } = args;
  const charsPerTick =
    args.charsPerTick ?? PACED_REVEAL_CHARS_PER_TICK;
  if (displayed.length >= arrived.length) return arrived;
  if (!arrived.startsWith(displayed)) return arrived;
  return arrived.slice(0, displayed.length + charsPerTick);
}
