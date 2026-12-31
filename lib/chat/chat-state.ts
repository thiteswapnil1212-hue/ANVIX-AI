/**
 * Chat state shapes — the conversation + message types ChatLayout
 * keeps in memory and syncs to the cloud.
 *
 * These used to live in lib/chat/guest-storage.ts under Guest*
 * names (the chat history lived in localStorage for signed-out
 * visitors). Guest mode is gone: the types are the same shapes —
 * the cloud layer already mirrored them — but the localStorage
 * persistence is deleted with it. The one-time reader for browsers
 * that still hold old guest keys lives in lib/chat/guest-migration.ts.
 *
 * Pure functions over plain data, unit-testable without a browser
 * (see chat-state.test.ts).
 */

import type { GroundingSource } from "../gemini/grounding.ts";
import type { GeneratedImage } from "../image-client.ts";
import {
  normalizeFolderName,
  normalizeTags,
} from "../chat-organization.ts";

/** One connected-tool (MCP) call shown as a step row on an answer. */
export interface ToolStepState {
  id: string;
  label: string;
  state: "running" | "done" | "error";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt?: string;
  /** Delivery status (assistant only; local display data — never
   *  persisted to the cloud). "error" marks a failed answer the
   *  user can retry (P0b retry fallback). */
  status?: "sending" | "sent" | "error";
  /** Transient pre-answer status (assistant only; local display
   *  data — never persisted to the cloud). Set from the `status`
   *  NDJSON event ("Thinking…"); cleared by the first thinking/text
   *  chunk, so it is only ever the line shown before real content
   *  arrives. */
  statusText?: string;
  /** Thought-summary text (assistant only; local display data). */
  thinking?: string;
  /** Grounded web sources (assistant only; local display data). */
  sources?: GroundingSource[];
  /** True when this answer was Web-ON but grounding degraded (the
   *  grounded attempt failed, or the grounding-quota cooldown was
   *  active), so it was answered from model knowledge with no
   *  sources. Assistant only; LOCAL display data — never persisted
   *  to the cloud (no column; it describes one request, not the
   *  message). Set from the `grounding-degraded` NDJSON event. */
  groundingDegraded?: boolean;
  /** Connected-tool (MCP) step rows for this answer (assistant only;
   *  local display data — never persisted to the cloud, same rule as
   *  `thinking`). Absent/empty = no tool ran, and the UI must not
   *  claim tools were used. Set from `tool-step` NDJSON events. */
  toolSteps?: ToolStepState[];
  /** Files attached to this message (user only; name + type, no data). */
  attachments?: { name: string; mimeType: string }[];
  /** A Pollinations image generated for this message (assistant only). */
  generatedImage?: GeneratedImage;
  /** The user prompt this answer replies to (assistant only). */
  comparePrompt?: string;
  /** Alternate answers for this assistant slot (Wave 1 feature 1).
   *  When present the list holds EVERY answer (oldest first,
   *  including the active one) and `content` always equals
   *  `variants[activeVariantIndex]`. Assistant only; session-only —
   *  never persisted to the cloud (no column; the cloud mapper drops
   *  unknown fields). On reload the active answer survives as
   *  `content` and only the alternates are gone. */
  variants?: string[];
  /** Index of the active answer in `variants`. Assistant only;
   *  session-only, like `variants`. */
  activeVariantIndex?: number;
  /** Pinned/bookmarked by the user (Wave 1 feature 3; migration
   *  0020; persisted by the cloud sync). Absent = unpinned.
   *  Declared here (before the feature-3 mapping lands) because the
   *  chat export format (§2) already marks pinned messages. */
  pinned?: boolean;
  /** Follow-up suggestion chips for this answer (migration 0036;
   *  I3; persisted by the cloud sync — `messages.follow_ups`).
   *  Assistant only. Absent = not requested yet (the "Suggest
   *  follow-ups" button shows); non-empty = the stored chips.
   *  Contrast with `variants`, which is session-only and never
   *  persisted: chips live ON the message object so the debounced
   *  sync flush sees the change and writes the row, and a reload
   *  hydrates them from the cloud. An empty model result is never
   *  stored — `followUps` stays undefined so the button stays for
   *  a retry. Regenerated answers get a new message id with no
   *  chips (chips describe the old answer's text, unlike `pinned`,
   *  which the regenerate path carries over). */
  followUps?: string[];
}

export interface ChatMeta {
  id: string;
  title: string;
  preview: string;
  updatedAt: string;
  createdAt: string;
  pinned?: boolean;
  /** Organization folder (null = no folder). */
  folder?: string | null;
  /** Lowercase tags. */
  tags?: string[];
  /** Id of the chat this one was branched from, if any. */
  forkedFrom?: string;
  /** Id of the message the branch was forked at, if any (migration
   *  0019 — persisted by the cloud sync alongside forkedFrom). */
  forkedAtMessageId?: string;
}

export interface ChatConversation extends ChatMeta {
  messages: ChatMessage[];
}

/** In-flight streamed answer, for interim state during a stream. */
export interface StreamingOverlay {
  conversationId: string;
  messageId: string;
  content: string;
  /** Transient pre-answer status ("Thinking…") — same rule as on
   *  ChatMessage: shown until the first thinking/text chunk clears
   *  it. Absent (undefined) until the `status` event arrives. */
  statusText?: string;
  thinking: string;
  sources: GroundingSource[];
  /** True once the `grounding-degraded` event arrived this stream.
   *  Absent (undefined) until then — the overlay starts unflagged. */
  groundingDegraded?: boolean;
  /** Connected-tool step rows arriving this stream (MCP Phase 1). */
  toolSteps?: ToolStepState[];
  /**
   * Paced visible text (streaming-instant-paced lane): the answer
   * as currently RENDERED — `content` is the arrived truth and only
   * ever grows, while `displayedContent` eases toward it at the
   * paced-reveal rate. The commit still uses `content`, so the
   * finished message always carries the full text; the display is a
   * view concern only.
   */
  displayedContent: string;
}

export const createTimestamp = (): string => new Date().toISOString();

export function sortConversations<T extends { updatedAt: string }>(
  conversations: T[]
): T[] {
  return [...conversations].sort(
    (a, b) =>
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

const isMessage = (value: unknown): value is ChatMessage => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const message = value as Record<string, unknown>;

  return (
    typeof message.id === "string" &&
    (message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string"
  );
};

export function normalizeMessage(
  value: unknown,
  fallbackCreatedAt: string
): ChatMessage | null {
  if (!isMessage(value)) {
    return null;
  }

  // Allow-list construction (audit L4): unknown stored fields are
  // dropped and every known field is type-checked, so a malformed
  // stored shape (followUps as a string, generatedImage.url as a
  // number, …) can neither throw during load nor reach the UI.
  const raw = value as unknown as Record<string, unknown>;
  const message: ChatMessage = {
    id: value.id,
    role: value.role,
    content: value.content,
    createdAt:
      typeof value.createdAt === "string"
        ? value.createdAt
        : fallbackCreatedAt,
  };
  if (
    raw.status === "sending" ||
    raw.status === "sent" ||
    raw.status === "error"
  ) {
    message.status = raw.status;
  }
  if (typeof raw.statusText === "string") message.statusText = raw.statusText;
  if (typeof raw.thinking === "string") message.thinking = raw.thinking;
  if (Array.isArray(raw.sources)) {
    const sources = raw.sources.filter(
      (source): source is GroundingSource =>
        Boolean(source) &&
        typeof source === "object" &&
        typeof (source as Record<string, unknown>).title === "string" &&
        typeof (source as Record<string, unknown>).uri === "string"
    );
    if (sources.length > 0) message.sources = sources;
  }
  if (raw.groundingDegraded === true) message.groundingDegraded = true;
  if (Array.isArray(raw.toolSteps)) {
    const toolSteps = raw.toolSteps.filter(
      (step): step is ToolStepState =>
        Boolean(step) &&
        typeof step === "object" &&
        typeof (step as Record<string, unknown>).id === "string" &&
        typeof (step as Record<string, unknown>).label === "string" &&
        ["running", "done", "error"].includes(
          String((step as Record<string, unknown>).state)
        )
    );
    if (toolSteps.length > 0) message.toolSteps = toolSteps;
  }
  if (Array.isArray(raw.attachments)) {
    const attachments = raw.attachments.filter(
      (attachment): attachment is { name: string; mimeType: string } =>
        Boolean(attachment) &&
        typeof attachment === "object" &&
        typeof (attachment as Record<string, unknown>).name === "string" &&
        typeof (attachment as Record<string, unknown>).mimeType === "string"
    );
    if (attachments.length > 0) message.attachments = attachments;
  }
  if (raw.generatedImage && typeof raw.generatedImage === "object") {
    const image = raw.generatedImage as Record<string, unknown>;
    if (typeof image.url === "string" && image.url) {
      message.generatedImage = {
        url: image.url,
        sourceUrl:
          typeof image.sourceUrl === "string" ? image.sourceUrl : image.url,
        prompt: typeof image.prompt === "string" ? image.prompt : "",
      };
    }
  }
  if (typeof raw.comparePrompt === "string") {
    message.comparePrompt = raw.comparePrompt;
  }
  if (
    Array.isArray(raw.variants) &&
    raw.variants.every((entry) => typeof entry === "string")
  ) {
    message.variants = raw.variants as string[];
    if (
      Number.isInteger(raw.activeVariantIndex) &&
      (raw.activeVariantIndex as number) >= 0 &&
      (raw.activeVariantIndex as number) < message.variants.length
    ) {
      message.activeVariantIndex = raw.activeVariantIndex as number;
    }
  }
  // Pinned: only literal `true` survives — `false`, other truthy
  // junk, and absent all mean unpinned.
  if (raw.pinned === true) message.pinned = true;
  if (
    Array.isArray(raw.followUps) &&
    raw.followUps.every((entry) => typeof entry === "string")
  ) {
    const followUps = (raw.followUps as string[])
      .map((entry) => entry.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (followUps.length > 0) message.followUps = followUps;
  }

  // A blob URL dies on reload — saved messages keep the Pollinations
  // URL so the image still loads (same rule as toPersistableImage in
  // image-client; inlined here so this module stays dependency-free
  // for the node test runner).
  if (
    message.generatedImage &&
    message.generatedImage.url.startsWith("blob:") &&
    message.generatedImage.sourceUrl
  ) {
    message.generatedImage = {
      ...message.generatedImage,
      url: message.generatedImage.sourceUrl,
    };
  }

  return message;
}

const normalizeMeta = (value: unknown): ChatMeta | null => {
  if (!value || typeof value !== "object") {
    return null;
  }

  const conversation = value as Record<string, unknown>;

  if (typeof conversation.id !== "string") {
    return null;
  }

  const now = createTimestamp();
  const updatedAt =
    typeof conversation.updatedAt === "string"
      ? conversation.updatedAt
      : now;

  return {
    id: conversation.id,
    title:
      typeof conversation.title === "string" &&
      conversation.title.trim()
        ? conversation.title
        : "New chat",
    preview:
      typeof conversation.preview === "string"
        ? conversation.preview
        : "",
    updatedAt,
    createdAt:
      typeof conversation.createdAt === "string"
        ? conversation.createdAt
        : updatedAt,
    pinned: Boolean(conversation.pinned),
    folder: normalizeFolderName(conversation.folder),
    tags: normalizeTags(conversation.tags),
    forkedFrom:
      typeof conversation.forkedFrom === "string"
        ? conversation.forkedFrom
        : undefined,
    forkedAtMessageId:
      typeof conversation.forkedAtMessageId === "string"
        ? conversation.forkedAtMessageId
        : undefined,
  };
};

export function normalizeConversation(
  value: unknown
): ChatConversation | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const meta = normalizeMeta(value);
  if (!meta) {
    return null;
  }

  const conversation = value as Record<string, unknown>;
  const now = createTimestamp();
  const messages = Array.isArray(conversation.messages)
    ? conversation.messages
        .map((message) => normalizeMessage(message, now))
        .filter(
          (message): message is ChatMessage => message !== null
        )
    : [];

  return {
    ...meta,
    preview:
      meta.preview ||
      messages[messages.length - 1]?.content ||
      "",
    messages,
  };
}

export function toMeta(conversation: ChatConversation): ChatMeta {
  return {
    id: conversation.id,
    title: conversation.title,
    preview: conversation.preview,
    updatedAt: conversation.updatedAt,
    createdAt: conversation.createdAt,
    pinned: conversation.pinned,
    folder: conversation.folder ?? null,
    tags: conversation.tags ?? [],
    forkedFrom: conversation.forkedFrom,
    forkedAtMessageId: conversation.forkedAtMessageId,
  };
}
