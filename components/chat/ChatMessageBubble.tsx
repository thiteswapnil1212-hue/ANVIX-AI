"use client";

import { memo, useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { Components } from "react-markdown";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Pin,
  RotateCcw,
  Sparkles,
  UserRound,
} from "lucide-react";
import type { GeneratedImage } from "@/lib/image-client";
import type { GroundingSource } from "@/lib/gemini/grounding";
import GeneratedImageView from "./GeneratedImageView";
import ComparePanel from "./ComparePanel";
import {
  parseArtifacts,
  type ChatArtifact,
} from "@/lib/artifacts";
import ArtifactCard from "./ArtifactCard";
import CopyButton from "./CopyButton";
import FollowUpChips from "./FollowUpChips";
import MessageActions from "./MessageActions";
import SourcesRow from "./SourcesRow";
import ThinkingBlock from "./ThinkingBlock";

// Lazy (perf): the markdown renderer is loaded without ssr: false,
// so the server still renders the content into the first HTML and
// only the library's JS moves to a separate chunk. The skeleton
// covers the rare case the chunk arrives late on the client.
const MarkdownContent = dynamic(() => import("./MarkdownContent"), {
  loading: () => (
    <div className="animate-pulse" aria-hidden="true">
      <div className="mb-3 h-4 w-3/4 rounded bg-white/[0.06]" />
      <div className="mb-3 h-4 w-full rounded bg-white/[0.06]" />
      <div className="h-4 w-2/3 rounded bg-white/[0.06]" />
    </div>
  ),
});

interface ChatMessageBubbleProps {
  role: "assistant" | "user";
  content: string;
  /** Transient pre-answer status (assistant only) — its own muted
   *  line, shown until the first thinking/text chunk clears it.
   *  Never appended to the thinking block. */
  statusText?: string;
  /** Thought-summary text streamed alongside the answer (assistant only). */
  thinking?: string;
  /** Grounded web sources for this answer (assistant only). */
  sources?: GroundingSource[];
  /** True when a Web-ON answer degraded to ungrounded model
   *  knowledge (assistant only). Shows a muted disclosure line
   *  when set and no sources arrived. */
  groundingDegraded?: boolean;
  /** Files the user attached to this message (user only). */
  attachments?: { name: string; mimeType: string }[];
  /** Branch/fork the chat at this message. Omit to hide the button. */
  onFork?: () => void;
  /** A Pollinations image generated for this message (assistant only). */
  generatedImage?: GeneratedImage;
  /** The user prompt this answer replies to (assistant only). */
  comparePrompt?: string;
  /** Open an artifact in the side panel (assistant only). */
  onOpenArtifact?: (artifact: ChatArtifact) => void;
  /** True while this assistant message is still streaming in. */
  isStreaming?: boolean;
  /** Delivery status (assistant only). "error" shows the Retry
   *  button (P0b: a stream that ended with no answer text). */
  status?: "sending" | "sent" | "error";
  /** Resend the prompt this failed answer replies to. Omit to
   *  hide the Retry button. */
  onRetry?: () => void;
  /** Save an edited user message (Wave 1 feature 1; user only).
   *  Omit to hide the Edit button. */
  onEdit?: (nextText: string) => void;
  /** Regenerate this assistant answer (Wave 1 feature 1; assistant
   *  only). The current answer is kept as a variant. */
  onRegenerate?: () => void;
  /** True once this conversation hit the regenerate cap (5/session). */
  regenerateDisabled?: boolean;
  /** Every answer for this assistant slot, oldest first, active
   *  included (Wave 1 feature 1; assistant only, session-only). */
  variants?: string[];
  /** Index of the active answer in `variants`. */
  activeVariantIndex?: number;
  /** Show the answer at this variant index. */
  onSwitchVariant?: (index: number) => void;
  /** True when this message is pinned (Wave 1 feature 3). */
  pinned?: boolean;
  /** Toggle the pin on this message (Wave 1 feature 3; both roles). */
  onTogglePin?: () => void;
  /**
   * In-chat find (Wave 2, P2-9): the current find query. User
   * messages (plain text) render every match wrapped in <mark>;
   * assistant (Markdown) messages do too, via the
   * rehypeFindHighlight plugin in MarkdownContent (code and math
   * excluded). The active match's message also gets the gold ring
   * (findActive).
   */
  findQuery?: string;
  /** True when this message holds the active find match. */
  findActive?: boolean;
  /**
   * Follow-up chips (Wave 2): the suggestions for this answer, or
   * null when not requested yet. Rendered only for the LAST
   * assistant message (MessageList passes the handlers only there).
   */
  followUps?: string[] | null;
  /** True while the suggestions for this answer are loading. */
  followUpsLoading?: boolean;
  /** Request suggestions for this answer (on-demand, one call). */
  onRequestFollowUps?: () => void;
  /** Send a suggested follow-up through the normal send path. */
  onFollowUp?: (text: string) => void;
  /**
   * Save prompt as template (Wave 2): save this user message as a
   * reusable template. Passed to MessageActions (user only).
   */
  onSaveTemplate?: () => void;
  /** True once this message has been saved as a template. */
  templateSaved?: boolean;
}

function AttachmentChips({
  attachments,
}: {
  attachments: { name: string; mimeType: string }[];
}) {
  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {attachments.map((attachment) => (
        <span
          key={attachment.name}
          className="
            inline-flex max-w-full items-center
            gap-1.5 rounded-lg border
            border-white/10 bg-white/[0.05]
            px-2 py-1
            text-[11px] font-medium text-zinc-300
          "
        >
          {attachment.mimeType === "application/pdf" ? (
            <FileText
              className="h-3 w-3 shrink-0 text-zinc-400"
              aria-hidden="true"
            />
          ) : (
            <ImageIcon
              className="h-3 w-3 shrink-0 text-zinc-400"
              aria-hidden="true"
            />
          )}
          <span className="truncate">{attachment.name}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * In-chat find (Wave 2): split plain user text on case-insensitive
 * matches and wrap each match in <mark>. React escapes the text, so
 * a query can never inject markup. Empty query → the text unchanged.
 */
function highlightFindMatches(text: string, query: string): ReactNode {
  const needle = query.trim().toLowerCase();
  if (!needle) return text;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  let key = 0;
  for (;;) {
    const at = lower.indexOf(needle, from);
    if (at === -1) break;
    if (at > from) parts.push(text.slice(from, at));
    parts.push(
      <mark key={key++} className="rounded bg-[#D4AF37]/45 text-inherit">
        {text.slice(at, at + needle.length)}
      </mark>
    );
    from = at + needle.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

const markdownComponents: Components = {
  a: ({ children, href, ...props }) => {
    const safeHref =
      href &&
      /^(https?:|mailto:|\/|#)/i.test(href) &&
      !/^\/\//.test(href)
        ? href
        : undefined;

    return (
      <a
        {...props}
        href={safeHref}
        target={safeHref?.startsWith("http") ? "_blank" : undefined}
        rel={safeHref?.startsWith("http") ? "noopener noreferrer" : undefined}
        className="
          break-words text-[#D4AF37] underline
          underline-offset-4 transition-colors
          hover:text-yellow-300
        "
      >
        {children}
      </a>
    );
  },

  pre: ({ children, ...props }) => {
    const codeChild = Array.isArray(children)
      ? children.find(
          (child) =>
            child &&
            typeof child === "object" &&
            "props" in child &&
            (child as { props?: { children?: unknown } }).props
        )
      : children;

    const codeProps =
      codeChild &&
      typeof codeChild === "object" &&
      "props" in codeChild
        ? (codeChild as {
            props?: {
              children?: unknown;
              className?: string;
            };
          }).props
        : undefined;

    const codeText =
      typeof codeProps?.children === "string"
        ? codeProps.children
        : Array.isArray(codeProps?.children)
          ? codeProps.children.join("")
          : "";

    const language =
      codeProps?.className?.match(/language-([\w+-]+)/)?.[1];

    return (
      <div className="my-4 min-w-0 overflow-hidden rounded-xl border border-white/10 bg-[#09090B]">
        <div className="
          flex min-h-10 items-center justify-between gap-3
          border-b border-white/[0.07] bg-white/[0.025]
          px-3 py-2
        ">
          <span className="truncate text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            {language || "Code"}
          </span>
          <CopyButton
            text={codeText}
            label="Copy code"
            className="min-h-7 shrink-0 px-2"
          />
        </div>

        <pre
          {...props}
          className="
            m-0 max-w-full overflow-x-auto p-4
            text-[13px] leading-6 text-zinc-200
            [tab-size:2]
          "
        >
          {children}
        </pre>
      </div>
    );
  },

  code: ({ className, children, ...props }) => {
    const isBlock = Boolean(className?.includes("language-"));

    return (
      <code
        {...props}
        className={
          isBlock
            ? `font-mono ${className || ""}`
            : `
              rounded-md border border-white/[0.06]
              bg-white/[0.07] px-1.5 py-0.5
              font-mono text-[0.9em] text-[#E9C96B]
              ${className || ""}
            `
        }
      >
        {children}
      </code>
    );
  },

  table: ({ children, ...props }) => (
    <div className="my-4 max-w-full overflow-x-auto rounded-xl border border-white/10">
      <table
        {...props}
        className="w-full min-w-max border-collapse text-left text-sm"
      >
        {children}
      </table>
    </div>
  ),

  th: ({ children, ...props }) => (
    <th
      {...props}
      className="
        border-b border-white/10 bg-white/[0.04]
        px-3 py-2.5 text-left font-semibold text-zinc-100
      "
    >
      {children}
    </th>
  ),

  td: ({ children, ...props }) => (
    <td
      {...props}
      className="border-b border-white/[0.06] px-3 py-2.5 text-zinc-300"
    >
      {children}
    </td>
  ),

  img: ({ alt }) => (
    <span className="text-xs text-zinc-500">
      [Image{alt ? `: ${alt}` : ""}]
    </span>
  ),
};

function ChatMessageBubble({
  role,
  content,
  statusText,
  thinking,
  sources,
  groundingDegraded,
  attachments,
  onFork,
  generatedImage,
  comparePrompt,
  onOpenArtifact,
  isStreaming = false,
  status,
  onRetry,
  onEdit,
  onRegenerate,
  regenerateDisabled,
  variants,
  activeVariantIndex,
  onSwitchVariant,
  pinned,
  onTogglePin,
  findQuery,
  findActive = false,
  followUps,
  followUpsLoading = false,
  onRequestFollowUps,
  onFollowUp,
  onSaveTemplate,
  templateSaved = false,
}: ChatMessageBubbleProps) {
  const isAssistant = role === "assistant";
  const [compareOpen, setCompareOpen] = useState(false);
  // Inline edit (Wave 1 feature 1, user only): the editor replaces
  // the message text; Save hands the trimmed text to onEdit, Esc or
  // Cancel closes without saving. Ctrl/Cmd+Enter saves.
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");

  const startEditing = () => {
    setEditDraft(content);
    setEditing(true);
  };
  const cancelEditing = () => setEditing(false);
  const saveEditing = () => {
    const trimmed = editDraft.trim();
    if (!trimmed || trimmed === content) {
      setEditing(false);
      return;
    }
    setEditing(false);
    onEdit?.(trimmed);
  };

  // Variant pager (Wave 1 feature 1, assistant only): shown once a
  // second answer exists. `variants` holds every answer, active
  // included, so the count is variants.length and the current number
  // is activeVariantIndex + 1.
  const variantCount = variants?.length ?? 0;
  const activeVariant =
    activeVariantIndex !== undefined &&
    activeVariantIndex >= 0 &&
    activeVariantIndex < variantCount
      ? activeVariantIndex
      : variantCount - 1;

  // Artifact blocks are extracted from assistant text so the raw
  // fence never renders as code — the card below opens the panel.
  // When no panel handler is wired up, the raw text is kept verbatim
  // instead: extracting without a card would hide the code.
  const {
    text: displayText,
    artifacts,
    buildingArtifact,
    buildingArtifactTitle,
  } = useMemo(
    () =>
      isAssistant && onOpenArtifact
        ? parseArtifacts(content, { streaming: isStreaming })
        : {
            text: content,
            artifacts: [] as ChatArtifact[],
            buildingArtifact: undefined as boolean | undefined,
            buildingArtifactTitle: undefined as string | undefined,
          },
    [content, isStreaming, isAssistant, onOpenArtifact]
  );

  const isEmptyAssistant =
    isAssistant &&
    !displayText.trim() &&
    !statusText?.trim() &&
    !thinking?.trim() &&
    !generatedImage &&
    artifacts.length === 0 &&
    !buildingArtifact;

  if (isEmptyAssistant) return null;

  return (
    <article
      aria-label={isAssistant ? "Assistant message" : "Your message"}
      className={`
        flex w-full items-start gap-2.5
        sm:gap-3
        ${isAssistant ? "justify-start" : "justify-end"}
      `}
    >
      {isAssistant && (
        <div
          className="
            mt-1 flex h-8 w-8 shrink-0 items-center
            justify-center rounded-xl border
            border-[#D4AF37]/25
            bg-gradient-to-br from-[#D4AF37]/[0.13]
            to-[#D4AF37]/[0.03]
            shadow-[0_0_18px_rgba(212,175,55,0.06)]
          "
          title="ANVIX AI"
        >
          <Sparkles
            className="h-4 w-4 text-[#D4AF37]"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        </div>
      )}

      <div
        className={`
          relative min-w-0
          ${
            isAssistant
              ? "max-w-[calc(100%-2.75rem)] sm:max-w-[82%]"
              : "max-w-[calc(100%-2.75rem)] sm:max-w-[76%]"
          }
        `}
      >
        {isAssistant && (
          <div className="mb-2 flex min-h-4 items-center gap-2 px-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.17em] text-[#D4AF37]">
              ANVIX AI
            </span>
            <span
              className="h-1 w-1 rounded-full bg-zinc-700"
              aria-hidden="true"
            />
            <span className="text-[10px] font-medium text-zinc-500">
              Assistant
            </span>
          </div>
        )}

        <div
          className={`
            relative min-w-0 rounded-2xl border
            px-4 py-3 transition-colors duration-200
            sm:px-5 sm:py-4
            ${
              // In-chat find (Wave 2, P2-9): the active match's
              // message gets a gold ring, and every match inside
              // the message text renders in <mark> (user plain
              // text directly; assistant Markdown via the
              // rehypeFindHighlight plugin).
              findActive ? " ring-2 ring-[#D4AF37] ring-offset-2 ring-offset-[#0B0B0C]" : ""
            }
            ${
              isAssistant
                ? `
                  rounded-tl-md border-white/[0.07]
                  bg-[#151518]/95 text-zinc-200
                  shadow-[0_8px_30px_rgba(0,0,0,0.12)]
                  hover:border-white/[0.12]
                `
                : `
                  rounded-tr-md border-[#D4AF37]/20
                  bg-gradient-to-br from-[#302E25]
                  to-[#24231F] text-zinc-100
                  shadow-[0_8px_30px_rgba(0,0,0,0.10)]
                  hover:border-[#D4AF37]/35
                `
            }
          `}
        >
          {/* Pinned chip (Wave 1 feature 3): visible without
              opening the action row, for both roles. */}
          {pinned ? (
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[#E9C96B]">
              <Pin className="h-3 w-3" aria-hidden="true" />
              Pinned
            </p>
          ) : null}

          <div
            className={`
              min-w-0 break-words [overflow-wrap:anywhere]
              text-[14px] leading-[1.8] sm:text-[15px]
              ${
                isAssistant
                  ? "selection:bg-[#D4AF37]/25"
                  : "whitespace-pre-wrap selection:bg-zinc-500/30"
              }
            `}
          >
            {/* R2 transient status: its own muted line while the
                answer is still being prepared — never part of the
                Thinking block, and cleared by the first real chunk,
                so it can only ever show before content arrives. */}
            {isAssistant && statusText?.trim() ? (
              <span className="mb-1 flex items-center gap-2 text-xs text-zinc-500">
                <span
                  className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#D4AF37]"
                  aria-hidden="true"
                />
                {statusText}
              </span>
            ) : null}

            {isAssistant && thinking?.trim() ? (
              <ThinkingBlock thinking={thinking} />
            ) : null}

            {isAssistant && generatedImage ? (
              <GeneratedImageView image={generatedImage} />
            ) : null}

            {!isAssistant && attachments && attachments.length > 0 ? (
              <AttachmentChips attachments={attachments} />
            ) : null}

            {isAssistant ? (
              isStreaming ? (
                // Plain text while streaming: re-parsing the whole
                // growing markdown on every chunk is quadratic work.
                // Full markdown renders once when the answer completes.
                // The text is the artifact-stripped display text, not
                // the raw content — an unfinished artifact fence
                // would otherwise show its raw HTML as plain text
                // mid-stream. The parse already runs per chunk in the
                // memo above, so this adds no extra work. In-chat
                // find (P2-9): plain text, so matches <mark> here
                // just like user text.
                <>
                  <p className="whitespace-pre-wrap">
                    {findQuery?.trim()
                      ? highlightFindMatches(displayText, findQuery)
                      : displayText}
                  </p>
                  {buildingArtifact ? (
                    <span className="mt-2 flex items-center gap-2 text-xs text-zinc-500">
                      <span
                        className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#D4AF37]"
                        aria-hidden="true"
                      />
                      Building{" "}
                      {buildingArtifactTitle
                        ? `${buildingArtifactTitle}…`
                        : "artifact…"}
                    </span>
                  ) : null}
                </>
              ) : (
              <MarkdownContent
                content={displayText}
                components={markdownComponents}
                findQuery={findQuery}
              />
              )
            ) : editing ? (
              <div>
                <textarea
                  value={editDraft}
                  onChange={(event) => setEditDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      cancelEditing();
                    } else if (
                      event.key === "Enter" &&
                      (event.ctrlKey || event.metaKey)
                    ) {
                      event.preventDefault();
                      saveEditing();
                    }
                  }}
                  rows={Math.min(8, Math.max(2, editDraft.split("\n").length))}
                  autoFocus
                  aria-label="Edit message"
                  className="
                    w-full resize-y rounded-lg border
                    border-[#D4AF37]/40 bg-black/30 px-3 py-2
                    text-[14px] leading-[1.8] text-zinc-100
                    outline-none focus:ring-2
                    focus:ring-[#D4AF37]/60
                  "
                />
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={saveEditing}
                    disabled={!editDraft.trim()}
                    className="
                      inline-flex min-h-11 items-center rounded-lg
                      bg-[#D4AF37] px-3 text-[13px] font-medium
                      text-black transition-opacity
                      hover:opacity-90 disabled:opacity-40
                      focus-visible:outline-none focus-visible:ring-2
                      focus-visible:ring-[#D4AF37]/60
                    "
                  >
                    Save &amp; resend
                  </button>
                  <button
                    type="button"
                    onClick={cancelEditing}
                    className="
                      inline-flex min-h-11 items-center rounded-lg
                      border border-white/10 bg-white/[0.04] px-3
                      text-[13px] font-medium text-zinc-300
                      transition-colors hover:bg-white/[0.08]
                      focus-visible:outline-none focus-visible:ring-2
                      focus-visible:ring-[#D4AF37]/60
                    "
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : // In-chat find (Wave 2, P2-9): user text is plain,
            // so every match renders in <mark>. (This branch is
            // user-only: the assistant branch above already ran —
            // completed answers via the MarkdownContent plugin,
            // streaming answers via highlightFindMatches above.)
            findQuery?.trim() ? (
              highlightFindMatches(content, findQuery)
            ) : (
              content
            )}
          </div>

          {/* Variant pager (Wave 1 feature 1): earlier answers are
              kept for this session only — a reload keeps the active
              answer and drops the alternates. */}
          {isAssistant &&
          !isStreaming &&
          variantCount > 1 &&
          onSwitchVariant ? (
            <div
              className="mt-3 flex items-center gap-1"
              title="Earlier answers are kept for this session only"
            >
              <button
                type="button"
                onClick={() =>
                  onSwitchVariant(Math.max(0, activeVariant - 1))
                }
                disabled={activeVariant <= 0}
                aria-label="Show previous answer"
                className="
                  inline-flex min-h-11 min-w-11 items-center
                  justify-center rounded-lg border border-white/10
                  bg-white/[0.04] text-zinc-400 transition-colors
                  hover:bg-white/[0.08] hover:text-zinc-200
                  disabled:opacity-40
                  focus-visible:outline-none focus-visible:ring-2
                  focus-visible:ring-[#D4AF37]/60
                "
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <span
                className="min-w-12 text-center text-xs font-medium text-zinc-500"
                aria-live="polite"
              >
                {activeVariant + 1} / {variantCount}
              </span>
              <button
                type="button"
                onClick={() =>
                  onSwitchVariant(
                    Math.min(variantCount - 1, activeVariant + 1)
                  )
                }
                disabled={activeVariant >= variantCount - 1}
                aria-label="Show next answer"
                className="
                  inline-flex min-h-11 min-w-11 items-center
                  justify-center rounded-lg border border-white/10
                  bg-white/[0.04] text-zinc-400 transition-colors
                  hover:bg-white/[0.08] hover:text-zinc-200
                  disabled:opacity-40
                  focus-visible:outline-none focus-visible:ring-2
                  focus-visible:ring-[#D4AF37]/60
                "
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {isAssistant && artifacts.length > 0 && onOpenArtifact ? (
            <div className="mt-1">
              {artifacts.map((artifact) => (
                <ArtifactCard
                  key={artifact.id}
                  artifact={artifact}
                  onOpen={onOpenArtifact}
                />
              ))}
            </div>
          ) : null}

          {/* P0b retry: a failed answer (status "error") shows Retry
              right under its text. The button resends the same
              prompt through the existing send path — no second one. */}
          {isAssistant && status === "error" && onRetry ? (
            <div className="mt-3">
              <button
                type="button"
                onClick={onRetry}
                aria-label="Retry sending this prompt"
                className="
                  inline-flex min-h-11 items-center gap-2
                  rounded-lg border border-[#D4AF37]/40
                  bg-[#D4AF37]/10 px-3 py-2
                  text-[13px] font-medium text-[#E9C96B]
                  transition-colors hover:bg-[#D4AF37]/20
                  focus-visible:outline-none
                  focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60
                "
              >
                <RotateCcw
                  className="h-4 w-4"
                  aria-hidden="true"
                />
                Retry
              </button>
            </div>
          ) : null}

          {isAssistant && sources && sources.length > 0 ? (
            <SourcesRow sources={sources} />
          ) : null}

          {/* Grounding disclosure (P4): Web was ON but the answer
              came back ungrounded — the grounded attempt failed or
              the grounding-quota cooldown was active — so say so
              instead of letting it pass as web-checked. Shown only
              when no sources arrived; a grounded answer never shows
              it. The flag is set only when the server actually
              degraded, so Web-OFF answers never show it either. */}
          {isAssistant &&
          groundingDegraded &&
          (!sources || sources.length === 0) ? (
            <p className="mt-2 text-xs leading-5 text-zinc-500">
              Web grounding unavailable — answered from model knowledge
            </p>
          ) : null}

          {/* Action row: always visible, quiet (P3 rebuild). The old
              hover-reveal + collapse wrapper is gone — no hover is
              needed to discover Branch / Listen / Compare / Copy,
              and the 2026-11-29 collapse trap (buttons landing
              outside the article, unclickable) cannot recur. */}
          <MessageActions
            isAssistant={isAssistant}
            content={content}
            onFork={onFork}
            comparePrompt={comparePrompt}
            compareOpen={compareOpen}
            onToggleCompare={() => setCompareOpen((open) => !open)}
            onEdit={
              !isAssistant && onEdit && !editing ? startEditing : undefined
            }
            onRegenerate={isAssistant ? onRegenerate : undefined}
            regenerateDisabled={regenerateDisabled}
            pinned={pinned}
            onTogglePin={onTogglePin}
            onSaveTemplate={!isAssistant ? onSaveTemplate : undefined}
            templateSaved={templateSaved}
          />

          {/* Follow-up chips (Wave 2): under the last assistant
              message only — MessageList passes the handlers only
              there. On-demand: nothing is fetched until the user
              taps the button. */}
          {isAssistant && onRequestFollowUps && onFollowUp ? (
            <FollowUpChips
              followUps={followUps ?? null}
              loading={followUpsLoading}
              onRequest={onRequestFollowUps}
              onFollowUp={onFollowUp}
            />
          ) : null}

          {isAssistant && compareOpen && comparePrompt?.trim() ? (
            <ComparePanel prompt={comparePrompt} />
          ) : null}
        </div>
      </div>

      {!isAssistant && (
        <div
          className="
            mt-1 flex h-8 w-8 shrink-0 items-center
            justify-center rounded-xl border
            border-white/[0.10] bg-[#202023] text-zinc-400
          "
          title="You"
        >
          <UserRound
            className="h-4 w-4"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        </div>
      )}
    </article>
  );
}

export default memo(ChatMessageBubble);
