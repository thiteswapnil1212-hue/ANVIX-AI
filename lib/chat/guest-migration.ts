/**
 * One-time guest → account migration (auth wall, 2026-11-30).
 *
 * Before the wall, signed-out visitors chatted as guests and their
 * history lived in localStorage under these keys:
 * - `anvix-guest-chats` (legacy single blob)
 * - `anvix-guest-chats:index` (metadata index)
 * - `anvix-guest-chat:<id>` (one conversation's messages)
 *
 * On the first sign-in after the wall ships, ChatLayout reads those
 * keys once with readGuestConversations(), imports every conversation
 * whose id is NOT already in the cloud (merge by id — this also fixes
 * the old gap where the import only ran when the cloud list was
 * empty), then deletes all three key families with clearGuestKeys()
 * so a second sign-in never re-imports.
 *
 * This module is the ONLY place that knows the old key names. After
 * the migration runs, nothing reads them again. Pure functions over
 * a minimal Storage interface so the round-trip is unit-testable
 * without a browser (see guest-migration.test.ts).
 */

import {
  createTimestamp,
  normalizeConversation,
  normalizeMessage,
  sortConversations,
  toMeta,
  type ChatConversation,
  type ChatMessage,
  type ChatMeta,
} from "./chat-state.ts";

export const STORAGE_LEGACY_KEY = "anvix-guest-chats";
export const STORAGE_INDEX_KEY = "anvix-guest-chats:index";
/** localStorage flag set when the guest dismissed the sign-in nudge. */
export const NUDGE_DISMISSED_KEY = "anvix-signin-nudge-dismissed";

export const conversationMessagesKey = (id: string): string =>
  `anvix-guest-chat:${id}`;

export interface GuestStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Parse the legacy full-blob shape ({ activeConversationId, conversations }). */
export function parseLegacyBlob(raw: string | null): {
  activeConversationId: string | null;
  conversations: ChatConversation[];
} {
  if (!raw) {
    return { activeConversationId: null, conversations: [] };
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!parsed || typeof parsed !== "object") {
      return { activeConversationId: null, conversations: [] };
    }

    const record = parsed as Record<string, unknown>;
    const conversations = Array.isArray(record.conversations)
      ? record.conversations
          .map(normalizeConversation)
          .filter(
            (
              conversation
            ): conversation is ChatConversation =>
              conversation !== null
          )
      : [];

    const sorted = sortConversations(conversations);
    const savedActiveId =
      typeof record.activeConversationId === "string"
        ? record.activeConversationId
        : null;
    const activeConversationId =
      savedActiveId &&
      sorted.some(
        (conversation) => conversation.id === savedActiveId
      )
        ? savedActiveId
        : sorted[0]?.id ?? null;

    return { activeConversationId, conversations: sorted };
  } catch {
    return { activeConversationId: null, conversations: [] };
  }
}

/** Parse the index shape ({ activeConversationId, conversations: metas }). */
export function parseIndex(raw: string | null): {
  activeConversationId: string | null;
  conversations: ChatMeta[];
} | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!parsed || typeof parsed !== "object") {
      return null;
    }

    const record = parsed as Record<string, unknown>;

    if (!Array.isArray(record.conversations)) {
      return null;
    }

    const conversations = record.conversations
      .map((value) => normalizeConversation(value))
      .filter(
        (conversation): conversation is ChatConversation =>
          conversation !== null
      )
      .map((conversation) => toMeta(conversation));
    const sorted = sortConversations(conversations);
    const savedActiveId =
      typeof record.activeConversationId === "string"
        ? record.activeConversationId
        : null;
    const activeConversationId =
      savedActiveId &&
      sorted.some((conversation) => conversation.id === savedActiveId)
        ? savedActiveId
        : sorted[0]?.id ?? null;

    return { activeConversationId, conversations: sorted };
  } catch {
    return null;
  }
}

export function readConversationMessages(
  storage: GuestStorage,
  id: string
): ChatMessage[] | null {
  try {
    const raw = storage.getItem(conversationMessagesKey(id));

    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return null;
    }

    const now = createTimestamp();
    return parsed
      .map((message) => normalizeMessage(message, now))
      .filter(
        (message): message is ChatMessage => message !== null
      );
  } catch {
    return null;
  }
}

/**
 * Read every guest conversation this browser holds: the index shape
 * (metadata + per-conversation message keys) first, the legacy blob
 * when no index exists (or it is corrupt and a legacy blob still
 * exists). Returns [] when there is nothing stored at all. Never
 * throws — corrupt storage reads as no conversations.
 */
export function readGuestConversations(
  storage: GuestStorage | null
): ChatConversation[] {
  if (!storage) return [];

  try {
    const index = parseIndex(storage.getItem(STORAGE_INDEX_KEY));
    if (index) {
      return index.conversations.map((meta) => ({
        ...meta,
        messages:
          readConversationMessages(storage, meta.id) ?? [],
      }));
    }
  } catch {
    // Fall through to the legacy blob below.
  }

  try {
    return parseLegacyBlob(storage.getItem(STORAGE_LEGACY_KEY))
      .conversations;
  } catch {
    return [];
  }
}

/**
 * Merge by id: the guest conversations NOT already in the cloud.
 * Anything already there (same id) stays untouched — the cloud copy
 * wins, so a re-import can never duplicate a conversation.
 */
export function selectMissingConversations(
  local: ChatConversation[],
  cloudIds: Set<string>
): ChatConversation[] {
  return local.filter(
    (conversation) => !cloudIds.has(conversation.id)
  );
}

/**
 * Delete every old guest key: the legacy blob, the index, each
 * per-conversation messages key for the ids read, and the dismissed
 * sign-in nudge flag. Runs after a successful import so a second
 * sign-in never re-imports. Never throws.
 */
export function clearGuestKeys(
  storage: GuestStorage | null,
  ids: string[]
): void {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_LEGACY_KEY);
    storage.removeItem(STORAGE_INDEX_KEY);
    storage.removeItem(NUDGE_DISMISSED_KEY);
    for (const id of ids) {
      storage.removeItem(conversationMessagesKey(id));
    }
  } catch {
    // Best-effort: a failed delete leaves stale keys, but the
    // import already landed in the cloud, so nothing is lost.
  }
}
