
"use client";

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowDown, ChevronDown, ChevronUp, Pin, Search, Sparkles, X } from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { GroundingSource } from "@/lib/gemini/grounding";
import type { GeneratedImage } from "@/lib/image-client";
import type { ChatArtifact } from "@/lib/artifacts";
import { newMessagesLabel } from "@/lib/chat/format-count";
import {
  bottomSpacerPx,
  easeScrollToward,
  firstRenderScrollTarget,
  followScrollTarget,
  isLastRowCutOff,
  SCROLL_GESTURE_TOLERANCE_PX,
  sendBatchScrollTarget,
  shouldShowJumpPill,
  shouldStreamFollow,
  shouldSuppressFollowReenable,
} from "@/lib/chat/scroll-anchor";
import ChatMessageBubble from "./ChatMessageBubble";
import {
  findMatches,
  flattenMatches,
  nextMatchIndex,
  prevMatchIndex,
  totalMatches,
} from "@/lib/chat/find-in-chat";

interface Message {
  id: string;
  role: "assistant" | "user";
  content: string;
  createdAt?: string | Date;
  status?: "sending" | "sent" | "error";
  /** Transient pre-answer status (assistant only; local display
   *  data). Shown as its own line until the first chunk clears it. */
  statusText?: string;
  /** Thought-summary text (assistant only; local display data). */
  thinking?: string;
  /** Grounded web sources (assistant only; local display data). */
  sources?: GroundingSource[];
  /** True when a Web-ON answer degraded to ungrounded model
   *  knowledge (assistant only; local display data). */
  groundingDegraded?: boolean;
  /** Files attached to this message (user only; local display data). */
  attachments?: { name: string; mimeType: string }[];
  /** A Pollinations image generated for this message (assistant only). */
  generatedImage?: GeneratedImage;
  /** The user prompt this answer replies to (assistant only). */
  comparePrompt?: string;
  /** Every answer for this assistant slot, oldest first, active
   *  included (Wave 1 feature 1; assistant only, session-only). */
  variants?: string[];
  /** Index of the active answer in `variants`. */
  activeVariantIndex?: number;
  /** Pinned/bookmarked by the user (Wave 1 feature 3). */
  pinned?: boolean;
  /** Follow-up suggestion chips for this answer (migration 0036;
   *  I3; persisted — absent = not requested yet). Assistant only. */
  followUps?: string[];
}

interface MessageListProps {
  messages?: Message[];
  isTyping?: boolean;
  /** Branch/fork the active chat at this message. Omit to hide. */
  onForkMessage?: (messageId: string) => void;
  /** Retry the failed answer at this message (P0b). Omit to hide Retry. */
  onRetryMessage?: (messageId: string) => void;
  /** Edit a user message inline (Wave 1 feature 1). Omit to hide Edit. */
  onEditMessage?: (messageId: string, nextText: string) => void;
  /** Regenerate an assistant answer (Wave 1 feature 1). Omit to hide. */
  onRegenerateMessage?: (messageId: string) => void;
  /** Show the answer at this variant index (Wave 1 feature 1). */
  onSwitchVariant?: (messageId: string, index: number) => void;
  /** True once this conversation hit the regenerate cap (5/session). */
  regenerateDisabled?: boolean;
  /** Toggle the pin on a message (Wave 1 feature 3). Omit to hide Pin. */
  onTogglePinMessage?: (messageId: string) => void;
  /**
   * Q2-2: true from a pin toggle until its cloud flush completes
   * — the pinned strip shows "Saving…" instead of leaving the
   * pin looking saved while the write is still in flight.
   */
  pinsSaving?: boolean;
  /** Open an artifact from a message in the side panel. */
  onOpenArtifact?: (artifact: ChatArtifact) => void;
  hasEarlierMessages?: boolean;
  loadingEarlierMessages?: boolean;
  onLoadEarlierMessages?: () => void;
  /**
   * In-chat find (Wave 2): ChatLayout owns the open flag (the
   * toolbar button toggles it); MessageList owns the query and the
   * active match. Highlights render only while open.
   */
  findOpen?: boolean;
  onFindOpenChange?: (open: boolean) => void;
  /**
   * Follow-up chips (Wave 2, persisted in I3): in-flight loading
   * flags per assistant message id (session-only — a reload
   * re-creates them empty, so no stuck spinner). The chips
   * themselves are read from `message.followUps`, not from a map.
   * Rendered under the LAST assistant message only.
   */
  followUpsLoadingByMessage?: Record<string, boolean>;
  /** Request suggestions for one assistant message (on-demand). */
  onRequestFollowUps?: (messageId: string) => void;
  /** Send a suggested follow-up through the normal send path. */
  onFollowUp?: (text: string) => void;
  /**
   * Save prompt as template (Wave 2): save one user message as a
   * reusable template. Message ids already saved this session, so
   * their buttons read "Saved ✓".
   */
  onSaveTemplateMessage?: (messageId: string) => void;
  savedTemplateMessageIds?: Set<string>;
}

const BOTTOM_THRESHOLD = 120;

// Clearance for a top-anchored row: on desktop the conversation
// toolbar overlays the top of the message area (44px tall). The
// list's own top padding (48px from sm up) already puts an anchored
// row 48px below the list top, so only a small extra nudge is
// needed to clear the toolbar with a gap. Below md there is no
// overlaid toolbar, so no clearance is applied.
const TOP_ANCHOR_CLEARANCE_PX = 12;

// The list's top padding: 48px from sm up, 40px below. Shared by
// the streaming follow loop and the stay-up pill watcher, which
// both measure the last row's end against the viewport.
function listTopPadPx(): number {
  return window.matchMedia("(min-width: 640px)").matches ? 48 : 40;
}

const MessageRow = memo(function MessageRow({
  message,
  onForkMessage,
  onRetryMessage,
  onOpenArtifact,
  onEditMessage,
  onRegenerateMessage,
  onSwitchVariant,
  regenerateDisabled,
  onTogglePinMessage,
  isStreaming = false,
  findQuery,
  findActive = false,
  followUps,
  followUpsLoading = false,
  onRequestFollowUps,
  onFollowUp,
  onSaveTemplate,
  templateSaved = false,
}: {
  message: Message;
  onForkMessage?: (messageId: string) => void;
  onRetryMessage?: (messageId: string) => void;
  onOpenArtifact?: (artifact: ChatArtifact) => void;
  onEditMessage?: (messageId: string, nextText: string) => void;
  onRegenerateMessage?: (messageId: string) => void;
  onSwitchVariant?: (messageId: string, index: number) => void;
  regenerateDisabled?: boolean;
  onTogglePinMessage?: (messageId: string) => void;
  isStreaming?: boolean;
  /** In-chat find (Wave 2): the query to <mark> in user messages. */
  findQuery?: string;
  /** In-chat find (Wave 2): this row holds the active match. */
  findActive?: boolean;
  /** Follow-up chips (Wave 2): suggestions for this answer, or
   *  null when not requested yet. Last assistant message only. */
  followUps?: string[] | null;
  /** Follow-up chips (Wave 2): suggestions are loading. */
  followUpsLoading?: boolean;
  /** Follow-up chips (Wave 2): request suggestions for this answer. */
  onRequestFollowUps?: () => void;
  /** Follow-up chips (Wave 2): send a suggested follow-up. */
  onFollowUp?: (text: string) => void;
  /** Save prompt as template (Wave 2): save this user message. */
  onSaveTemplate?: () => void;
  /** Save prompt as template (Wave 2): already saved this session. */
  templateSaved?: boolean;
}) {
  // No entrance animation: virtualized rows remount on scroll and
  // the animation would replay (flicker) every time.
  return (
    <div>
      <ChatMessageBubble
        role={message.role}
        content={message.content}
        statusText={message.statusText}
        thinking={message.thinking}
        sources={message.sources}
        groundingDegraded={message.groundingDegraded}
        attachments={message.attachments}
        onFork={
          onForkMessage
            ? () => onForkMessage(message.id)
            : undefined
        }
        generatedImage={message.generatedImage}
        comparePrompt={message.comparePrompt}
        onOpenArtifact={onOpenArtifact}
        isStreaming={isStreaming}
        status={message.status}
        onRetry={
          onRetryMessage
            ? () => onRetryMessage(message.id)
            : undefined
        }
        onEdit={
          onEditMessage && message.role === "user"
            ? (nextText) => onEditMessage(message.id, nextText)
            : undefined
        }
        onRegenerate={
          onRegenerateMessage && message.role === "assistant"
            ? () => onRegenerateMessage(message.id)
            : undefined
        }
        regenerateDisabled={regenerateDisabled}
        variants={message.variants}
        activeVariantIndex={message.activeVariantIndex}
        onSwitchVariant={
          onSwitchVariant && message.role === "assistant"
            ? (index) => onSwitchVariant(message.id, index)
            : undefined
        }
        pinned={message.pinned}
        onTogglePin={
          onTogglePinMessage
            ? () => onTogglePinMessage(message.id)
            : undefined
        }
        findQuery={findQuery}
        findActive={findActive}
        followUps={followUps}
        followUpsLoading={followUpsLoading}
        onRequestFollowUps={onRequestFollowUps}
        onFollowUp={onFollowUp}
        onSaveTemplate={onSaveTemplate}
        templateSaved={templateSaved}
      />
    </div>
  );
});

function TypingIndicator() {
  return (
    <div className="flex items-start gap-3 sm:gap-3.5">
      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#D4AF37]/20 bg-[#D4AF37]/[0.07] shadow-[0_0_20px_rgba(212,175,55,0.04)]">
        <Sparkles
          className="h-4 w-4 text-[#D4AF37]"
          strokeWidth={1.8}
          aria-hidden="true"
        />

        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border-2 border-[#0B0B0C] bg-[#D4AF37]" />
      </div>

      <div className="min-w-0">
        <p className="mb-2 text-xs font-medium text-zinc-500">
          ANVIX AI
        </p>

        <div
          className="inline-flex min-h-11 items-center gap-1.5 rounded-2xl rounded-tl-md border border-white/[0.07] bg-[#151518] px-4 py-3"
          role="status"
          aria-label="ANVIX AI is thinking"
        >
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-500 [animation-delay:-0.3s]" />
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-500 [animation-delay:-0.15s]" />
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#D4AF37]" />
        </div>
      </div>
    </div>
  );
}

export default function MessageList({
  messages = [],
  isTyping = false,
  onForkMessage,
  onRetryMessage,
  onOpenArtifact,
  onEditMessage,
  onRegenerateMessage,
  onSwitchVariant,
  regenerateDisabled,
  onTogglePinMessage,
  pinsSaving = false,
  hasEarlierMessages = false,
  loadingEarlierMessages = false,
  onLoadEarlierMessages,
  findOpen = false,
  onFindOpenChange,
  followUpsLoadingByMessage,
  onRequestFollowUps,
  onFollowUp,
  onSaveTemplateMessage,
  savedTemplateMessageIds,
}: MessageListProps) {
  // Pinned strip (Wave 1 feature 3): pinned messages with their row
  // indices, so a tap jumps via the existing scrollToRow. Default
  // open; the list caps at max-h-48 so many pins never eat the chat.
  const pinnedEntries = useMemo(
    () =>
      messages
        .map((message, index) => ({ message, index }))
        .filter(({ message }) => message.pinned === true),
    [messages]
  );
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Whether the view follows the growing last row. Opt-in ONLY:
  // the "Jump to latest" pill (scrollToBottom) or a manual scroll
  // back to the bottom turns it on. Stay-up (2026-11-29): the send
  // jump, the programmatic-scroll guard, and the streaming loop
  // itself never turn it on, so during a plain stream the view
  // stays put while the answer streams in below it. The layout
  // effect still reads it at send time as "the reader is at/near
  // the bottom" — the send jump runs only then.
  const autoScrollRef = useRef(true);
  const frameRef = useRef<number | null>(null);
  // A programmatic scroll (auto-scroll / streaming pin) fires scroll
  // events at intermediate positions while it animates; without this
  // guard those events flip auto-scroll off and pop the jump pill
  // even though the reader never scrolled away.
  const programmaticScrollUntilRef = useRef(0);
  const previousCountRef = useRef(messages.length);
  const previousLastIdRef = useRef(
    messages[messages.length - 1]?.id ?? ""
  );
  const previousFirstIdRef = useRef(messages[0]?.id ?? "");
  // Scroll anchor recorded when "load earlier messages" is clicked:
  // the layout effect restores the viewport after the prepend so
  // the reader stays on the same message instead of jumping.
  const prependAnchorRef = useRef<{
    scrollHeight: number;
    scrollTop: number;
  } | null>(null);
  const firstRenderRef = useRef(true);
  // Set when the layout effect jumps to the bottom once for a
  // just-sent prompt: the streaming follow effect skips exactly
  // one run (the send commit) so it cannot yank the view to the
  // bottom before the jump scroll runs. Following resumes on the
  // next streamed chunk.
  const skipStreamingPinOnceRef = useRef(false);
  // Mirror of isTyping for the streaming follow loop, whose
  // requestAnimationFrame closure cannot see the prop otherwise.
  const isTypingRef = useRef(isTyping);
  // When the last stream ended: the follow loop keeps running for
  // STREAM_SETTLE_MS after that — but only when following was
  // opted into during that stream (see shouldStreamFollow). A
  // plain stay-up stream has no settle loop: after it ends the
  // view stays where the reader left it.
  const streamEndAtRef = useRef(0);
  // The follow loop's pending frame, so it can be stopped and
  // cleaned up instead of running after unmount.
  const followRafRef = useRef<number | null>(null);
  // True while the follow loop is actively easing the view toward
  // the growing last row. handleScroll ignores position bookkeeping
  // while this is set: the loop's own steps arrive as scroll events
  // at intermediate positions that are not the reader scrolling away.
  const followingRef = useRef(false);
  // Last scrollTop the follow loop itself set. A scroll event that
  // finds the position moved UP from it (past rounding, while the
  // reader is not near the bottom) is a real user scroll — a
  // scrollbar drag or an arrow key — not one of our own steps.
  const lastFollowScrollTopRef = useRef(0);
  // ScrollTop of the last processed scroll event: programmatic
  // scrolls in this list only ever move the view down, so an
  // up-move past the tolerance is the reader scrolling away, even
  // inside a programmatic-scroll guard window.
  const lastScrollTopRef = useRef(0);
  // When the reader last scrolled by hand (wheel, touch drag,
  // scrollbar drag, arrow key): the post-stream yank gate
  // (shouldSuppressFollowReenable) uses it to tell a real return
  // to the bottom apart from the stream-end markdown collapse
  // clamping the view there. 0 = no gesture recorded yet.
  const lastUserGestureAtRef = useRef(0);
  // Last touch Y, for telling a touch drag's direction apart.
  const lastTouchYRef = useRef<number | null>(null);

  const [showScrollButton, setShowScrollButton] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  // Scrollable room below the last row, fed to the virtualizer as
  // paddingEnd (see bottomSpacerPx). It was built for the old
  // top anchor, but it stays: it gives the last row room above
  // the composer, and the isLastRowCutOff / followScrollTarget
  // geometry depends on it. Measured from the container itself
  // so it tracks resizes and composer-height changes; the ref
  // mirror is what isNearBottom reads, so the "bottom" stays the
  // last row, not the end of the spacer.
  const [bottomSpacerPxState, setBottomSpacerPxState] = useState(0);
  const bottomSpacerPxRef = useRef(0);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const updateSpacer = () => {
      const next = bottomSpacerPx(container.clientHeight);
      if (next !== bottomSpacerPxRef.current) {
        bottomSpacerPxRef.current = next;
        setBottomSpacerPxState(next);
      }
    };

    updateSpacer();
    const observer = new ResizeObserver(updateSpacer);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const latestMessage = messages[messages.length - 1];
  const firstMessageId = messages[0]?.id ?? "";
  const showingAssistant = latestMessage?.role === "assistant";

  const shouldShowTypingIndicator =
    isTyping &&
    (!showingAssistant || !latestMessage?.content?.trim());

  // Virtualized rows (perf): only the viewport + overscan are in the
  // DOM, so very long chats scroll smoothly instead of mounting
  // hundreds of markdown bubbles. Row heights are dynamic
  // (measureElement); the inter-row gap rides inside each row
  // (pb-4 mobile / pb-6 desktop) so it is part of the measured
  // size. The typing indicator
  // is the last virtual row while it is shown, so scrolling to the
  // bottom always lands on it instead of cutting it off.
  // Trade-off: browser find-in-page (Ctrl+F) no longer finds
  // off-screen messages, because they are not in the DOM.
  const totalCount =
    messages.length + (shouldShowTypingIndicator ? 1 : 0);
  // useVirtualizer returns functions the React Compiler cannot
  // memoize safely, so it skips memoizing this component — that is
  // the intended behaviour for a virtualizer (it owns mutable
  // measurement state), not a defect.
  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: totalCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 150,
    overscan: 5,
    // Room below the last row (see the spacer state above). The
    // virtualizer's last-row "end" alignment subtracts paddingEnd
    // again, so scroll-to-bottom still lands the last row at the
    // viewport bottom.
    paddingEnd: bottomSpacerPxState,
  });

  const isNearBottom = useCallback(() => {
    const container = scrollRef.current;

    if (!container) return true;

    // Distance to the last row, not to the end of the bottom
    // spacer: after scroll-to-bottom the last row sits at the
    // viewport bottom with only the 48px bottom padding below it.
    const distance =
      container.scrollHeight -
      bottomSpacerPxRef.current -
      container.scrollTop -
      container.clientHeight;

    return distance <= BOTTOM_THRESHOLD;
  }, []);

  const updateScrollButton = useCallback((visible: boolean) => {
    setShowScrollButton((current) =>
      current === visible ? current : visible
    );
  }, []);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      if (totalCount === 0) return;

      programmaticScrollUntilRef.current = Date.now() + 800;
      rowVirtualizer.scrollToIndex(totalCount - 1, {
        align: "end",
        behavior,
      });

      // Opt-in: jumping to the latest re-enables following for the
      // rest of the stream (stay-up). The pill tap and a manual
      // scroll to the bottom are the only paths that set this.
      autoScrollRef.current = true;
      updateScrollButton(false);
      setUnreadCount(0);
    },
    [updateScrollButton, rowVirtualizer, totalCount]
  );

  // Jump to the bottom ONCE (P2, spec cases 1, 2, 6): the send
  // move. Instant, not smooth — a smooth animation gets
  // interrupted mid-flight. A one-off move, NOT an opt-in:
  // following stays off, so the view then stays put while the
  // reply streams in below. Mirror of scrollToRow minus the
  // start-anchor nudge (TOP_ANCHOR_CLEARANCE_PX applies only to
  // align: "start").
  const jumpToBottomOnce = useCallback(() => {
    if (totalCount === 0) return;

    programmaticScrollUntilRef.current = Date.now() + 800;
    rowVirtualizer.scrollToIndex(totalCount - 1, {
      align: "end",
      behavior: "auto",
    });

    // One-off move, NOT an opt-in to following (spec cases 1, 2, 6).
    autoScrollRef.current = false;
    updateScrollButton(false);
    setUnreadCount(0);
  }, [rowVirtualizer, totalCount, updateScrollButton]);

  const scheduleScroll = useCallback(
    (behavior: ScrollBehavior = "auto") => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }

      frameRef.current = requestAnimationFrame(() => {
        scrollToBottom(behavior);
        frameRef.current = null;
      });
    },
    [scrollToBottom]
  );

  // Scroll a specific row into place (the top anchor). A "start"
  // anchor is instant, not smooth: a smooth animation would be
  // interrupted mid-flight. The desktop toolbar overlays the top of
  // the message area, so an anchored row is nudged down past it.
  // P2 note: a send no longer anchors — it jumps to the bottom
  // once (jumpToBottomOnce). This stays for the row-anchoring
  // paths that remain.
  const scrollToRow = useCallback(
    (
      index: number,
      align: "start" | "end",
      behavior: ScrollBehavior = "auto"
    ) => {
      programmaticScrollUntilRef.current = Date.now() + 800;
      rowVirtualizer.scrollToIndex(index, { align, behavior });

      if (align === "start") {
        const container = scrollRef.current;

        if (
          container &&
          window.matchMedia("(min-width: 768px)").matches
        ) {
          container.scrollTop = Math.max(
            0,
            container.scrollTop - TOP_ANCHOR_CLEARANCE_PX
          );
        }
      }

      // Stay-up: the anchor is a one-off move, not an opt-in to
      // following; only the pill or a manual scroll to the bottom
      // re-enables following.
      autoScrollRef.current = false;
      updateScrollButton(false);
      setUnreadCount(0);
    },
    [rowVirtualizer, updateScrollButton]
  );

  // Pinned jump (Wave 1 feature 3): a strip tap anchors the pinned
  // row at the top. On mobile the strip closes after the jump so the
  // message itself gets the screen; on desktop it stays open.
  const jumpToPinned = useCallback(
    (index: number) => {
      scrollToRow(index, "start");
      if (window.matchMedia("(max-width: 767px)").matches) {
        setPinnedOpen(false);
      }
    },
    [scrollToRow]
  );

  // --- In-chat find (Wave 2) -------------------------------------------
  // Query + active match live here; the open flag lives in
  // ChatLayout (toolbar button). Matches recompute from the current
  // messages on every render, so a streaming answer is searchable
  // the moment its text lands. The active index is clamped, never
  // reset, when messages change — a new message arriving must not
  // yank the reader back to the first match.
  const [findQuery, setFindQuery] = useState("");
  const [activeFindIndex, setActiveFindIndex] = useState(-1);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const findMatchGroups = useMemo(
    () => (findOpen ? findMatches(messages, findQuery) : []),
    [findOpen, messages, findQuery]
  );
  const flatFindMatches = useMemo(
    () => flattenMatches(findMatchGroups),
    [findMatchGroups]
  );
  const findTotal = totalMatches(findMatchGroups);
  const safeActiveFindIndex =
    flatFindMatches.length === 0
      ? -1
      : Math.min(Math.max(activeFindIndex, 0), flatFindMatches.length - 1);
  const activeFindMessageIndex =
    safeActiveFindIndex === -1
      ? -1
      : flatFindMatches[safeActiveFindIndex].messageIndex;

  const jumpToFindMatch = useCallback(
    (flatIndex: number) => {
      if (flatFindMatches.length === 0) return;
      const clamped = Math.min(
        Math.max(flatIndex, 0),
        flatFindMatches.length - 1
      );
      setActiveFindIndex(clamped);
      scrollToRow(flatFindMatches[clamped].messageIndex, "start");
    },
    [flatFindMatches, scrollToRow]
  );

  const handleFindQueryChange = useCallback(
    (value: string) => {
      setFindQuery(value);
      // Jump to the first match as the user types — computed
      // synchronously here so the jump does not wait for a render.
      const groups = findMatches(messages, value);
      const flat = flattenMatches(groups);
      if (flat.length > 0) {
        setActiveFindIndex(0);
        scrollToRow(flat[0].messageIndex, "start");
      } else {
        setActiveFindIndex(-1);
      }
    },
    [messages, scrollToRow]
  );

  const stepFind = useCallback(
    (direction: 1 | -1) => {
      if (flatFindMatches.length === 0) return;
      const next =
        direction === 1
          ? nextMatchIndex(safeActiveFindIndex, flatFindMatches.length)
          : prevMatchIndex(safeActiveFindIndex, flatFindMatches.length);
      jumpToFindMatch(next);
    },
    [flatFindMatches.length, safeActiveFindIndex, jumpToFindMatch]
  );

  // Follow-up chips (Wave 2): the last assistant message in the
  // list is the only one that gets chips. Recomputed per render —
  // a streaming answer becomes the last assistant message the
  // moment its first chunk commits.
  const lastAssistantIndex = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index--) {
      if (messages[index].role === "assistant") return index;
    }
    return -1;
  }, [messages]);

  // Focus the input when the bar opens.
  useEffect(() => {
    if (findOpen) findInputRef.current?.focus();
  }, [findOpen]);

  // Ctrl/Cmd+F opens the bar, Esc closes it. MessageList mounts
  // only in the chat view, so the window listener is already
  // scoped to chat; typing in a field keeps the browser's own
  // find (the guard below lets those keystrokes through).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inField =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        if (inField) return;
        event.preventDefault();
        onFindOpenChange?.(true);
      } else if (event.key === "Escape" && findOpen) {
        onFindOpenChange?.(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [findOpen, onFindOpenChange]);

  const scheduleScrollToRow = useCallback(
    (index: number, align: "start" | "end") => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }

      frameRef.current = requestAnimationFrame(() => {
        scrollToRow(index, align, "auto");
        frameRef.current = null;
      });
    },
    [scrollToRow]
  );

  // rAF wrapper for jumpToBottomOnce, mirroring
  // scheduleScrollToRow: cancel any pending frame, then jump on
  // the next frame so the layout has settled first.
  const scheduleJumpToBottomOnce = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
    }

    frameRef.current = requestAnimationFrame(() => {
      jumpToBottomOnce();
      frameRef.current = null;
    });
  }, [jumpToBottomOnce]);

  const handleLoadEarlier = useCallback(() => {
    const container = scrollRef.current;
    if (container) {
      prependAnchorRef.current = {
        scrollHeight: container.scrollHeight,
        scrollTop: container.scrollTop,
      };
    }
    onLoadEarlierMessages?.();
  }, [onLoadEarlierMessages]);

  // A real user scroll gesture takes effect immediately, even
  // inside a programmatic-scroll guard window or while the
  // streaming follow loop is running: following stops, the jump
  // pill appears, and the guard is cleared so the scroll event the
  // gesture produces is read as the reader's own position. Only an
  // upward gesture stops following — scrolling down is the reader
  // rejoining the bottom, which handleScroll re-enables on arrival.
  // Runs synchronously in the gesture event, before any scroll
  // event: the follow loop's next frame would otherwise overwrite
  // the reader's scrollTop before handleScroll ever saw it.
  const handleUserScrollUp = useCallback(() => {
    lastUserGestureAtRef.current = Date.now();
    programmaticScrollUntilRef.current = 0;
    autoScrollRef.current = false;
    updateScrollButton(true);
  }, [updateScrollButton]);

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (event.deltaY < 0) {
        handleUserScrollUp();
      } else if (event.deltaY > 0) {
        // Scrolling down by wheel is also a reader gesture: it
        // counts for the post-stream yank gate (a wheel-down to
        // the bottom after stream end re-enables following).
        lastUserGestureAtRef.current = Date.now();
      }
    },
    [handleUserScrollUp]
  );

  const handleTouchStart = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      lastTouchYRef.current = event.touches[0]?.clientY ?? null;
    },
    []
  );

  const handleTouchMove = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const previousY = lastTouchYRef.current;
      const currentY = event.touches[0]?.clientY ?? null;
      if (previousY === null || currentY === null) return;
      // Any drag — either direction — is a reader gesture, so it
      // counts for the post-stream yank gate.
      lastUserGestureAtRef.current = Date.now();
      // Finger moving down drags the content up.
      if (currentY > previousY) {
        handleUserScrollUp();
      }
      lastTouchYRef.current = currentY;
    },
    [handleUserScrollUp]
  );

  // Start the streaming follow loop unless it is already running.
  // Safe to call from any scroll path: it no-ops unless following
  // was opted into (pill tap or manual scroll to the bottom — see
  // shouldStreamFollow) and a stream is running or inside the
  // post-stream settle window. A plain stream never starts it:
  // stay-up means the view stays put while the answer grows.
  const ensureFollowLoop = useCallback(() => {
    if (followRafRef.current !== null) return;
    if (
      !shouldStreamFollow({
        followingEnabled: autoScrollRef.current,
        isStreaming: isTypingRef.current,
        streamEndAtMs: streamEndAtRef.current,
        nowMs: Date.now(),
      })
    ) {
      return;
    }

    const step = () => {
      const container = scrollRef.current;
      if (
        !container ||
        !shouldStreamFollow({
          followingEnabled: autoScrollRef.current,
          isStreaming: isTypingRef.current,
          streamEndAtMs: streamEndAtRef.current,
          nowMs: Date.now(),
        })
      ) {
        followRafRef.current = null;
        followingRef.current = false;
        return;
      }

      if (
        isLastRowCutOff({
          totalSizePx: rowVirtualizer.getTotalSize(),
          paddingEndPx: bottomSpacerPxRef.current,
          topPadPx: listTopPadPx(),
          scrollTopPx: container.scrollTop,
          clientHeightPx: container.clientHeight,
        })
      ) {
        followingRef.current = true;
        const next = easeScrollToward({
          currentPx: container.scrollTop,
          targetPx: followScrollTarget({
            totalSizePx: rowVirtualizer.getTotalSize(),
            paddingEndPx: bottomSpacerPxRef.current,
            topPadPx: listTopPadPx(),
            clientHeightPx: container.clientHeight,
          }),
        });
        container.scrollTop = next;
        lastFollowScrollTopRef.current = next;
      } else {
        followingRef.current = false;
      }

      followRafRef.current = requestAnimationFrame(step);
    };

    followRafRef.current = requestAnimationFrame(step);
  }, [rowVirtualizer]);

  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const scrollTop = container.scrollTop;

    // While the streaming follow loop is easing the view, its own
    // steps arrive as scroll events. A step only ever moves the
    // view toward the growing last row; a position that moved UP
    // from the last step the loop set — while the reader is not
    // near the bottom — is a real user scroll (scrollbar drag,
    // arrow key), so stop following at once instead of yanking the
    // reader back down.
    if (followingRef.current) {
      if (
        scrollTop <
          lastFollowScrollTopRef.current -
            SCROLL_GESTURE_TOLERANCE_PX &&
        !isNearBottom()
      ) {
        lastUserGestureAtRef.current = Date.now();
        followingRef.current = false;
        autoScrollRef.current = false;
        updateScrollButton(true);
      }
      lastScrollTopRef.current = scrollTop;
      return;
    }

    // A scroll event that moved UP since the last one is the reader
    // scrolling away — even inside a programmatic-scroll guard
    // window (the jump pill / anchor animations). Programmatic
    // scrolls in this list only ever move the view down, so an
    // up-move while the reader is not near the bottom is always
    // the reader. A clamped scrollTop after a conversation switch
    // or a resize lands at the bottom, so nearBottom() keeps it
    // from being mistaken for a gesture.
    if (
      scrollTop < lastScrollTopRef.current - SCROLL_GESTURE_TOLERANCE_PX &&
      !isNearBottom()
    ) {
      lastUserGestureAtRef.current = Date.now();
      programmaticScrollUntilRef.current = 0;
      autoScrollRef.current = false;
      updateScrollButton(true);
      lastScrollTopRef.current = scrollTop;
      return;
    }
    lastScrollTopRef.current = scrollTop;

    // Ignore scroll events fired by our own programmatic scrolls
    // while they settle: mid-animation positions are not the reader
    // scrolling away from the bottom. Stay-up: settling a
    // programmatic scroll must NOT re-enable following — the send
    // jump settles here, and it leaves following off, so the
    // view stays put while the answer streams in.
    if (Date.now() < programmaticScrollUntilRef.current) {
      updateScrollButton(false);
      setUnreadCount(0);
      return;
    }

    const nearBottom = isNearBottom();

    // Post-stream yank gate (P2, spec case 3 — audit #10): the
    // stream-end markdown swap collapses the row and the view
    // clamps to the bottom, which reads as "near the bottom".
    // If no reader gesture has been recorded since the stream
    // ended, that reading is the collapse, not the reader
    // returning — do NOT flip auto-scroll back on and do NOT
    // start the follow loop. The pill state is the only thing
    // updated. (The opted-in settle loop is unaffected: the
    // streaming effect already started it at the stream-end
    // commit, and ensureFollowLoop no-ops while it runs.)
    if (
      shouldSuppressFollowReenable({
        streamEndAtMs: streamEndAtRef.current,
        lastGestureAtMs: lastUserGestureAtRef.current,
        nowMs: Date.now(),
      })
    ) {
      updateScrollButton(!nearBottom);
    } else {
      autoScrollRef.current = nearBottom;
      updateScrollButton(!nearBottom);

      if (nearBottom) {
        setUnreadCount(0);
        // The reader is back at the bottom: resume following if a
        // stream is running or the post-stream settle window is open.
        ensureFollowLoop();
      }
    }
  }, [isNearBottom, updateScrollButton, ensureFollowLoop]);

  // Follow new messages, unless the reader has intentionally
  // scrolled away from the bottom.
  useLayoutEffect(() => {
    const previousCount = previousCountRef.current;
    const previousLastId = previousLastIdRef.current;
    const previousFirstId = previousFirstIdRef.current;

    const newMessageAdded = messages.length > previousCount;
    const latestMessageChanged =
      (latestMessage?.id ?? "") !== previousLastId;

    // Older messages prepended by "load earlier": keep the viewport
    // steady (scrollHeight grows by the prepended content) and do
    // not count them as unread new messages. The last message must
    // be unchanged — that distinguishes a prepend from switching to
    // another conversation (whose first id also changes).
    const anchor = prependAnchorRef.current;
    prependAnchorRef.current = null;
    const prepended =
      anchor !== null &&
      previousFirstId !== "" &&
      firstMessageId !== previousFirstId &&
      messages.length > previousCount &&
      (latestMessage?.id ?? "") === previousLastId;

    previousCountRef.current = messages.length;
    previousLastIdRef.current = latestMessage?.id ?? "";
    previousFirstIdRef.current = firstMessageId;

    if (prepended && anchor) {
      const container = scrollRef.current;
      if (container) {
        container.scrollTop =
          anchor.scrollTop +
          (container.scrollHeight - anchor.scrollHeight);
      }
      return;
    }

    if (firstRenderRef.current) {
      firstRenderRef.current = false;

      // First-message fix (2026-11-29), jump-to-bottom-once
      // (P2, 2026-12-01): a mount that already has messages AND
      // a live stream is the first send in a fresh chat —
      // ChatLayout only mounts this list once messages exist, so
      // the send batch is already here. Jump to the bottom once
      // like a send and stay up; the old scroll-to-bottom here
      // opted following in and the view chased the whole first
      // stream. A mount with history and no stream (opening a
      // saved conversation) keeps landing at the bottom.
      const firstRenderTarget = firstRenderScrollTarget({
        roles: messages.map((message) => message.role),
        isStreaming: isTyping,
      });

      if (firstRenderTarget === "bottom") {
        if (isTyping) {
          // A mount mid-send: jump to the bottom ONCE, do NOT opt
          // into following (spec case 6). The skip flag guards
          // the send commit exactly like the send branch below —
          // without it the streaming effect's first run would see
          // autoScrollRef still at its initial true and start
          // the follow loop before the jump's rAF lands.
          skipStreamingPinOnceRef.current = true;
          scheduleJumpToBottomOnce();
        } else {
          // A history mount with no stream: land at the bottom.
          // The follow opt-in is harmless — nothing streams, and
          // the next send jumps anyway.
          scheduleScroll("auto");
        }
      } else if (firstRenderTarget !== null) {
        skipStreamingPinOnceRef.current = true;
        scheduleScrollToRow(
          firstRenderTarget.index,
          firstRenderTarget.align
        );
      }
      // null: scroll nowhere — the pill watcher shows the way down
      // once the reply outgrows the viewport.

      return;
    }

    if (newMessageAdded || latestMessageChanged) {
      const addedRoles = messages
        .slice(previousCount)
        .map((message) => message.role);

      if (sendBatchScrollTarget({ addedRoles }) === "bottom-once") {
        // A send jumps to the bottom ONCE (spec cases 1, 2, 6):
        // UNCONDITIONALLY, even when the reader had scrolled up —
        // their own message must become visible. One-off move,
        // NOT an opt-in to following (jumpToBottomOnce leaves
        // autoScrollRef off), so the view then stays put while
        // the reply streams in below.
        skipStreamingPinOnceRef.current = true;
        scheduleJumpToBottomOnce();
      } else if (autoScrollRef.current) {
        // Assistant-only appends (e.g. a research run finishing)
        // still pin to the bottom when following, as before.
        scheduleScroll("smooth");
      } else {
        setUnreadCount((count) => count + 1);
        updateScrollButton(true);
      }

      return;
    }

    // Response start deliberately scrolls nowhere: the send batch
    // already jumped to the bottom once (above), and the streaming
    // follow below takes over the moment the reply grows past the
    // viewport. The old typing-started smooth scroll to the bottom
    // yanked the prompt away before the first word streamed in.
    // The deps are intentionally narrow (length + ids, not the
    // messages array): this effect must not re-run on every streamed
    // chunk — per-chunk following is the streaming follow effect's job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    messages.length,
    latestMessage?.id,
    firstMessageId,
    isTyping,
    scheduleScroll,
    scheduleScrollToRow,
    scheduleJumpToBottomOnce,
    updateScrollButton,
  ]);

  // A "load earlier" click that returned no older messages
  // leaves the anchor set with nothing to restore; clear it so a
  // later conversation switch cannot mistake it for a prepend.
  useEffect(() => {
    if (!hasEarlierMessages) {
      prependAnchorRef.current = null;
    }
  }, [hasEarlierMessages]);

  // The virtualizer's total size, read once per render and used
  // as a dependency of the streaming effect below — the pill
  // watcher MUST re-run when it changes. First-message pill fix
  // (2026-11-29): at the stream-end commit the assistant bubble
  // swaps plain text for lazily-loaded MarkdownContent, whose
  // loading skeleton is short (~166px), so the effect run at that
  // commit correctly sees the last row as NOT cut off. When the
  // markdown chunk lands a moment later the row grows to its full
  // height — but messages / isTyping / totalCount are all
  // unchanged by then, so without this dep nothing re-runs the
  // watcher and the pill never appears on a first message (live:
  // 4,758-char reply, row cut off by 284px, pill never shown).
  // The virtualizer re-renders this component when a measurement
  // lands (its scrollHeight grows), so this value changes then
  // and the watcher re-evaluates with the fresh total. The
  // opted-in follow loop is unaffected: it reads a fresh total
  // every animation frame already.
  const virtualTotalSize = rowVirtualizer.getTotalSize();

  // Streaming stay-up (2026-11-29 — this REVERSES the ChatGPT-style
  // follow built in the v24 lane): while the reply streams, the
  // viewport NEVER moves on its own. The answer streams in below
  // while the view stays where the send jump left it.
  //
  // The old behaviour eased the view toward the growing last row
  // on every 100 ms snapshot flush (an eased follow loop instead
  // of the original instant jump per flush). The user now says the
  // view going down as output arrives is itself the problem —
  // "output niche aye but chat upar hi rahe" — so the loop only
  // runs when the reader explicitly opted back into following for
  // this stream: tapping "Jump to latest", or scrolling back to
  // the bottom by hand (see shouldStreamFollow). The send jump,
  // the programmatic-scroll guard, and the loop itself never opt
  // the view in.
  //
  // What this effect does on every streamed chunk instead: it
  // watches whether the growing reply extends below the viewport
  // (isLastRowCutOff) and, when it does and following is off,
  // shows the "Jump to latest" pill — the reader's way back down.
  // A short reply stays put under its prompt with no pill and no
  // movement.
  //
  // Settle: the loop keeps running for STREAM_SETTLE_MS after the
  // stream ends — but ONLY when following was opted into. At
  // stream end the bubble swaps plain text for full markdown and
  // the markdown chunk's loading skeleton flashes first — the row
  // collapses for ~300 ms, the view clamps to the top, and nothing
  // would scroll it back. An opted-in loop idles through that
  // flash (the short row is not cut off) and eases the view back
  // down the moment the markdown lands and the row is cut off
  // again. A plain stay-up stream has no settle loop: after it
  // ends the view stays where the reader left it.
  useEffect(() => {
    const wasTyping = isTypingRef.current;
    isTypingRef.current = isTyping;
    if (!isTyping && wasTyping) {
      streamEndAtRef.current = Date.now();
    }

    // A just-jumped prompt owns this commit: the layout effect
    // already scheduled its scroll to the bottom. Skip one run so the
    // view is not moved before the jump scroll runs; the pill
    // watcher and (opted-in) following resume on the next
    // streamed chunk.
    if (skipStreamingPinOnceRef.current) {
      skipStreamingPinOnceRef.current = false;
      return;
    }

    // The reply outgrew the viewport while the view stayed put:
    // show the jump pill so the reader can go to the latest when
    // they choose to. While following, the view already tracks
    // the end, so no pill.
    const container = scrollRef.current;
    if (
      container &&
      shouldShowJumpPill({
        followingEnabled: autoScrollRef.current,
        lastRowCutOff: isLastRowCutOff({
          // The render-time total (see virtualTotalSize above):
          // the watcher must judge the row with the total it was
          // re-run for, not a possibly-stale re-read.
          totalSizePx: virtualTotalSize,
          paddingEndPx: bottomSpacerPxRef.current,
          topPadPx: listTopPadPx(),
          scrollTopPx: container.scrollTop,
          clientHeightPx: container.clientHeight,
        }),
      })
    ) {
      updateScrollButton(true);
    }

    ensureFollowLoop();
  }, [
    messages,
    isTyping,
    rowVirtualizer,
    totalCount,
    virtualTotalSize,
    ensureFollowLoop,
    updateScrollButton,
  ]);

  // Reposition when the viewport changes. While a reply streams,
  // the (opted-in) follow loop owns the position — it re-reads
  // clientHeight every frame — so a resize must not jump the view
  // to the bottom. Stay-up: a plain stream has no loop, so a
  // resize during it moves nothing either.
  useEffect(() => {
    const handleResize = () => {
      if (autoScrollRef.current && !isTypingRef.current) {
        scheduleScroll("auto");
      }
    };

    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, [scheduleScroll]);

  // Clean up pending animation frames.
  useEffect(() => {
    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
      if (followRafRef.current !== null) {
        cancelAnimationFrame(followRafRef.current);
        followRafRef.current = null;
      }
    };
  }, []);

  if (messages.length === 0 && !isTyping) {
    return null;
  }

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent">
      {/* Pinned strip (Wave 1 feature 3): a flex sibling ABOVE the
          scroll container, never inside it — an in-flow header in
          the scroll area would shift the virtualizer's rows. No
          strip at all when nothing is pinned. P2-11: the "Load
          earlier" pill and the top fade live in the scroll-area
          wrapper below this strip, never anchored to the outer
          column, so they cannot overlap it. */}
      {pinnedEntries.length > 0 ? (
        <div className="z-20 shrink-0 border-b border-white/[0.06] bg-[#0B0B0C]">
          <button
            type="button"
            onClick={() => setPinnedOpen((open) => !open)}
            aria-expanded={pinnedOpen}
            className="
              flex min-h-11 w-full items-center gap-2 px-4
              text-left text-xs font-medium text-zinc-300
              transition-colors hover:text-zinc-100
              focus-visible:outline-none focus-visible:ring-2
              focus-visible:ring-inset focus-visible:ring-[#D4AF37]/60
            "
          >
            <Pin className="h-3.5 w-3.5 shrink-0 text-[#D4AF37]" aria-hidden="true" />
            <span>
              Pinned ({pinnedEntries.length})
            </span>
            {pinsSaving && (
              <span
                role="status"
                className="shrink-0 text-[11px] font-normal text-zinc-500"
              >
                Saving…
              </span>
            )}
            {pinnedOpen ? (
              <ChevronUp className="ml-auto h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
            ) : (
              <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
            )}
          </button>
          {pinnedOpen ? (
            <ul className="max-h-48 overflow-y-auto px-2 pb-2">
              {pinnedEntries.map(({ message, index }) => {
                const preview = message.content
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 80);
                const created = message.createdAt
                  ? new Date(message.createdAt)
                  : null;
                const when =
                  created && !Number.isNaN(created.getTime())
                    ? created.toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "";
                return (
                  <li key={message.id}>
                    <button
                      type="button"
                      onClick={() => jumpToPinned(index)}
                      aria-label={`Jump to pinned message: ${preview || "empty message"}`}
                      className="
                        flex min-h-11 w-full items-center gap-2.5
                        rounded-lg px-2 py-2 text-left
                        transition-colors hover:bg-white/[0.06]
                        focus-visible:outline-none focus-visible:ring-2
                        focus-visible:ring-[#D4AF37]/60
                      "
                    >
                      <span className="shrink-0 text-[11px] font-semibold text-[#D4AF37]">
                        {message.role === "user" ? "You" : "ANVIX AI"}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-300">
                        {preview || "(empty message)"}
                      </span>
                      {when ? (
                        <span className="shrink-0 text-[11px] text-zinc-500">
                          {when}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* In-chat find bar (Wave 2): a flex sibling ABOVE the scroll
          container, like the pinned strip — never inside the
          virtualizer. Highlights render only while open; closing
          keeps the query so reopening resumes where the user left
          off. */}
      {findOpen ? (
        <div
          className="z-20 flex shrink-0 items-center gap-1.5 border-b border-white/[0.06] bg-[#0B0B0C] px-3 py-2"
          role="search"
          aria-label="Find in chat"
        >
          <Search
            className="h-4 w-4 shrink-0 text-zinc-500"
            aria-hidden="true"
          />
          <input
            ref={findInputRef}
            value={findQuery}
            onChange={(event) => handleFindQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                stepFind(event.shiftKey ? -1 : 1);
              }
            }}
            placeholder="Find in this chat"
            aria-label="Find in this chat"
            className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#0D0D0D] px-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-[#D4AF37]/40"
          />
          <span
            className="shrink-0 text-xs tabular-nums text-zinc-500"
            aria-live="polite"
          >
            {findQuery.trim()
              ? findTotal === 0
                ? "No matches"
                : `${safeActiveFindIndex + 1} / ${findTotal}`
              : ""}
          </span>
          <button
            type="button"
            disabled={findTotal === 0}
            onClick={() => stepFind(-1)}
            aria-label="Previous match"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] text-zinc-400 transition hover:text-white disabled:opacity-40"
          >
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={findTotal === 0}
            onClick={() => stepFind(1)}
            aria-label="Next match"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] text-zinc-400 transition hover:text-white disabled:opacity-40"
          >
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onFindOpenChange?.(false)}
            aria-label="Close find"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] text-zinc-400 transition hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Scroll area (P2-11): the top fade, the "Load earlier" pill
          and the scroll container live in this wrapper, BELOW the
          pinned strip — the pill used to be anchored to the outer
          column (top-3) and overlap the strip whenever both were
          visible. The wrapper starts below the strip, so no overlap
          is possible in any strip state (collapsed or open). The
          bottom fade and Jump pill stay anchored to the outer
          column, at the true bottom. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* Top edge fade */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-5 bg-gradient-to-b from-[#0B0B0C]/50 to-transparent"
        />

        {/* Load earlier messages: a floating pill, not an inline row —
            it must stay outside the virtualizer's measured area or
            scroll offsets drift by its height. */}
        {hasEarlierMessages && (
          <button
            type="button"
            onClick={handleLoadEarlier}
            disabled={loadingEarlierMessages}
            className="
              absolute left-1/2 top-3 z-30
              md:top-14
              inline-flex -translate-x-1/2 items-center gap-1.5
              rounded-full border border-white/[0.12]
              bg-[#19191D]/95 px-3.5 py-2
              text-xs font-medium text-zinc-300
              shadow-[0_8px_30px_rgba(0,0,0,0.45)]
              transition hover:border-[#D4AF37]/40
              hover:text-[#D4AF37]
              disabled:opacity-50
            "
          >
            <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
            {loadingEarlierMessages
              ? "Loading earlier messages…"
              : "Load earlier messages"}
          </button>
        )}

        {/* Scroll container. scroll-pt keeps the first row clear of the
            header bar, the top fade, and the overlaid desktop toolbar
            when scrolled (or jumped) to the top. */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          onWheel={handleWheel}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          className="
            min-h-0 flex-1 overflow-y-auto overscroll-contain
            scroll-pt-12
            [scrollbar-color:#3f3f46_transparent]
            [scrollbar-width:thin]
            [&::-webkit-scrollbar]:w-1.5
            [&::-webkit-scrollbar-track]:bg-transparent
            [&::-webkit-scrollbar-thumb]:rounded-full
            [&::-webkit-scrollbar-thumb]:bg-zinc-800
            hover:[&::-webkit-scrollbar-thumb]:bg-zinc-700
          "
        >
          <div
            className="
              mx-auto w-full max-w-5xl
              px-3 pb-10 pt-10
              sm:px-5 sm:pb-12 sm:pt-12
              lg:px-8 lg:pt-12
            "
          >
            <div
              style={{
                height: rowVirtualizer.getTotalSize(),
                position: "relative",
              }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualItem) => {
                const message = messages[virtualItem.index];

                return (
                  // Row gap only: the action row now lives in-flow
                  // inside each bubble (always visible, 44px), so the
                  // wrapper no longer reserves overflow room for
                  // collapsed buttons — the 2026-11-29 collapse trap
                  // is gone with it.
                  <div
                    key={virtualItem.key}
                    ref={rowVirtualizer.measureElement}
                    data-index={virtualItem.index}
                    className="absolute left-0 top-0 w-full pb-4 sm:pb-6"
                    style={{
                      transform: `translateY(${virtualItem.start}px)`,
                    }}
                  >
                    {message ? (
                      <MessageRow
                        message={message}
                        onForkMessage={onForkMessage}
                        onRetryMessage={onRetryMessage}
                        onOpenArtifact={onOpenArtifact}
                        onEditMessage={onEditMessage}
                        onRegenerateMessage={onRegenerateMessage}
                        onSwitchVariant={onSwitchVariant}
                        regenerateDisabled={regenerateDisabled}
                        onTogglePinMessage={onTogglePinMessage}
                        isStreaming={
                          isTyping &&
                          message.role === "assistant" &&
                          virtualItem.index === messages.length - 1
                        }
                        findQuery={findOpen ? findQuery : undefined}
                        findActive={
                          findOpen &&
                          virtualItem.index === activeFindMessageIndex
                        }
                        followUps={
                          virtualItem.index === lastAssistantIndex
                            ? (message.followUps ?? null)
                            : undefined
                        }
                        followUpsLoading={
                          virtualItem.index === lastAssistantIndex
                            ? (followUpsLoadingByMessage?.[message.id] ??
                              false)
                            : false
                        }
                        onRequestFollowUps={
                          virtualItem.index === lastAssistantIndex &&
                          onRequestFollowUps
                            ? () => onRequestFollowUps(message.id)
                            : undefined
                        }
                        onFollowUp={
                          virtualItem.index === lastAssistantIndex
                            ? onFollowUp
                            : undefined
                        }
                        onSaveTemplate={
                          message.role === "user" && onSaveTemplateMessage
                            ? () => onSaveTemplateMessage(message.id)
                            : undefined
                        }
                        templateSaved={
                          savedTemplateMessageIds?.has(message.id) ?? false
                        }
                      />
                    ) : (
                      <TypingIndicator />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom edge fade */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-8 bg-gradient-to-t from-[#0B0B0C]/30 to-transparent"
      />

      {/* Jump to latest */}
      {showScrollButton && messages.length > 0 && (
        <button
          type="button"
          onClick={() => scrollToBottom("smooth")}
          aria-label={newMessagesLabel(unreadCount)}
          title="Jump to latest"
          className="
            absolute bottom-5 left-1/2 z-30
            flex h-11 min-w-11 -translate-x-1/2
            items-center justify-center gap-2
            rounded-full border border-white/[0.12]
            bg-[#19191D]/95 px-3 text-zinc-300
            shadow-[0_8px_30px_rgba(0,0,0,0.45)]
            transition-all duration-200
            hover:-translate-x-1/2 hover:-translate-y-0.5
            hover:border-[#D4AF37]/40
            hover:bg-[#222225] hover:text-[#D4AF37]
            active:scale-95
            focus-visible:outline-none
            focus-visible:ring-2 focus-visible:ring-[#D4AF37]
          "
        >
          <ArrowDown className="h-4 w-4" strokeWidth={2} />

          {unreadCount > 0 && (
            <span className="text-xs font-medium tabular-nums">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>
      )}
    </div>
  );
}