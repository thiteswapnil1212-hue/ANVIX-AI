import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "./client.ts";
import { getAuthHeaders } from "../api/auth-headers.ts";
import { normalizeFolderName, normalizeTags } from "../chat-organization.ts";
import {
  isMissingColumnError,
  mapMessageRow,
  mapProfileRow,
  toMessageInsertRow,
  type CloudMessage,
  type CloudProfile,
  type MessageRow,
  type ProfilePersonalisationCounts,
  type ProfileRow,
} from "./cloud-mapping.ts";

// Re-exported so existing import sites (`@/lib/supabase/cloud`) keep
// working; the shapes live in `./cloud-mapping.ts` (pure, unit-tested).
export type { CloudMessage, CloudProfile } from "./cloud-mapping.ts";

/**
 * Cloud persistence for chats and generated projects (Supabase).
 *
 * Shapes intentionally mirror the browser-local types in
 * components/chat/ChatLayout.tsx and lib/project/project-schema.ts so the
 * UI can swap storage backends without changing its state model:
 * timestamps are ISO strings and ids are UUIDs end to end.
 *
 * Every function no-ops safely (returns null / false) when Supabase is
 * not configured on the deployment, so an unconfigured deployment
 * never breaks.
 *
 * New `messages` / `profiles` columns (migration 0002: thinking,
 * sources, attachments, mode, custom_instructions, default_chat_mode,
 * default_thinking; migration 0022: inferred_interests,
 * interests_updated_at) are read and written when the deployment has
 * them; on an older schema the same calls retry without those
 * columns, so sync keeps working instead of failing the whole load.
 */

export interface CloudConversation {
  id: string;
  title: string;
  preview: string;
  pinned?: boolean;
  /** Folder name, or null for no folder (see migration 20261122). */
  folder?: string | null;
  /** Lowercase tags (see migration 20261122). */
  tags?: string[];
  /** Id of the chat this one was branched from, if any (migration
   *  0019). Undefined when the caller never carried it. */
  forkedFrom?: string;
  /** Id of the message the branch was forked at (migration 0019). */
  forkedAtMessageId?: string;
  createdAt: string;
  updatedAt: string;
  messages: CloudMessage[];
}

export interface CloudProject {
  id: string;
  name: string;
  framework: string;
  files: { path: string; content: string; language: string }[];
  prompt?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ConversationRow {
  id: string;
  title: string;
  preview: string;
  pinned: boolean;
  folder?: string | null;
  tags?: string[];
  forked_from?: string | null;
  forked_at_message_id?: string | null;
  /** Soft-delete marker (migration 0037). Null/undefined = live. */
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface ProjectRow {
  id: string;
  name: string;
  framework: string;
  files: CloudProject["files"];
  prompt: string | null;
  created_at: string;
  updated_at: string;
}

// ------------------------------------------------------------- conversations

export interface CloudConversationMeta {
  id: string;
  title: string;
  preview: string;
  pinned?: boolean;
  /** Folder name, or null for no folder (see migration 20261122). */
  folder?: string | null;
  /** Lowercase tags (see migration 20261122). */
  tags?: string[];
  /** Id of the chat this one was branched from, if any (migration
   *  0019). Undefined when the caller never carried it. */
  forkedFrom?: string;
  /** Id of the message the branch was forked at (migration 0019). */
  forkedAtMessageId?: string;
  createdAt: string;
  updatedAt: string;
}

// List-first loading (perf): fetch conversation metadata only, newest
// first, paginated. Messages load on demand per conversation via
// fetchConversationMessages, so sign-in no longer downloads the whole
// history (messages included) up front.
export async function fetchConversationList(
  userId: string,
  options?: { limit?: number; before?: string }
): Promise<CloudConversationMeta[] | null> {
  if (!supabase) return null;

  // Narrowed once here: `supabase` is a module binding, so a closure
  // cannot rely on the null check above — capture the narrowed value.
  const db = supabase;
  const limit = options?.limit ?? 20;

  const runQuery = async (columns: string) => {
    let query = db
      .from("conversations")
      .select(columns)
      .eq("user_id", userId)
      .order("updated_at", { ascending: false });

    if (options?.before) {
      query = query.lt("updated_at", options.before);
    }

    return query.range(0, limit - 1);
  };

  // Selects the migration-0012 columns (folder, tags) and the
  // migration-0019 columns (forked_from, forked_at_message_id) and
  // the migration-0037 column (deleted_at), and retries without them
  // on an older schema — the same legacy retry as
  // fetchConversationMessages, so sign-in still lists chats instead
  // of failing the whole load when the deployment predates those
  // columns. Soft-deleted rows are dropped client-side below, so a
  // missing deleted_at (pre-0037 live apply) simply means "nothing
  // is soft-deleted yet".
  let { data, error } = await runQuery(
    "id, title, preview, pinned, folder, tags, forked_from, forked_at_message_id, deleted_at, created_at, updated_at"
  );

  if (error && isMissingColumnError(error)) {
    ({ data, error } = await runQuery(
      "id, title, preview, pinned, created_at, updated_at"
    ));
  }

  if (error || !data) {
    console.warn("Unable to load cloud conversation list.", error);
    return null;
  }

  // Reliability (2026-12-10) — soft delete (migration 0037): a row
  // with deleted_at set is in the trash, not the sidebar. The list
  // query never returns it, so a deleted chat cannot come back on
  // the next sign-in.
  return (data as unknown as ConversationRow[])
    .filter((row) => !row.deleted_at)
    .map((row) => ({
    id: row.id,
    title: row.title,
    preview: row.preview,
    pinned: row.pinned,
    folder: row.folder,
    tags: row.tags,
    forkedFrom: row.forked_from ?? undefined,
    forkedAtMessageId: row.forked_at_message_id ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

// Messages for one conversation, latest `limit` first (fetched newest
// first, then reversed to chronological order). Pass `before` (the
// createdAt of the oldest loaded message) to page older messages.
// Selects the migration-0002 columns (thinking, sources, attachments,
// mode) and the migration-0019 columns (compare_prompt,
// generated_image) and the migration-0020 column (pinned) and the
// migration-0036 column (follow_ups), and retries without them on an
// older schema.
const MESSAGE_COLUMNS =
  "id, conversation_id, role, content, thinking, sources, attachments, mode, compare_prompt, generated_image, pinned, follow_ups, created_at";
const MESSAGE_COLUMNS_LEGACY =
  "id, conversation_id, role, content, created_at";

// Q2 (Compare persistence, 2026-12-05): delay before retrying a
// full message insert that failed with PGRST204. A PGRST204 right
// after a migration apply is usually a stale PostgREST schema cache,
// not an old schema — the cache reloads within seconds of the DDL
// NOTIFY, so one delayed full retry (2–5 s) usually lands the new
// columns instead of falling back to the legacy six.
const MESSAGE_FULL_INSERT_RETRY_DELAY_MS = 3000;

export async function fetchConversationMessages(
  userId: string,
  conversationId: string,
  options?: { limit?: number; before?: string }
): Promise<CloudMessage[] | null> {
  if (!supabase) return null;

  // Narrowed once here: `supabase` is a module binding, so a closure
  // cannot rely on the null check above — capture the narrowed value.
  const db = supabase;
  const limit = options?.limit ?? 100;

  const runQuery = async (columns: string) => {
    let query = db
      .from("messages")
      .select(columns)
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false });

    if (options?.before) {
      query = query.lt("created_at", options.before);
    }

    return query.range(0, limit - 1);
  };

  let { data, error } = await runQuery(MESSAGE_COLUMNS);

  if (error && isMissingColumnError(error)) {
    ({ data, error } = await runQuery(MESSAGE_COLUMNS_LEGACY));
  }

  if (error || !data) {
    console.warn("Unable to load cloud messages.", error);
    return null;
  }

  return ((data as unknown as MessageRow[]) ?? [])
    .map(mapMessageRow)
    .reverse();
}

// Upsert the conversation row only (no message rewrite). Use for
// title/pin changes; a rename used to rewrite all of that
// conversation's messages through syncConversation.
export async function syncConversationMeta(
  userId: string,
  conversation: CloudConversationMeta
): Promise<boolean> {
  if (!supabase) return false;

  // Folder/tags are known-only columns: when the caller never carried
  // them (undefined — e.g. a conversation loaded before the columns
  // existed), OMIT them instead of writing null/[], or the meta path
  // would silently wipe an assignment the cloud already holds.
  const row = {
    id: conversation.id,
    user_id: userId,
    title: conversation.title,
    preview: conversation.preview,
    pinned: Boolean(conversation.pinned),
    ...(conversation.folder !== undefined
      ? { folder: normalizeFolderName(conversation.folder) }
      : {}),
    ...(conversation.tags !== undefined
      ? { tags: normalizeTags(conversation.tags) }
      : {}),
    created_at: conversation.createdAt,
    updated_at: conversation.updatedAt,
  };

  const { error } = await supabase
    .from("conversations")
    .upsert(row, { onConflict: "id" });

  if (error && isMissingColumnError(error)) {
    // Migration-0012 columns (folder, tags) missing on an older
    // schema: retry without them so the meta sync still lands
    // instead of failing the whole write — the same legacy retry as
    // fetchConversationList / fetchConversationMessages. Only
    // reachable after a successful list load, so latent and bounded.
    const { error: legacyError } = await supabase
      .from("conversations")
      .upsert(
        {
          id: conversation.id,
          user_id: userId,
          title: conversation.title,
          preview: conversation.preview,
          pinned: Boolean(conversation.pinned),
          created_at: conversation.createdAt,
          updated_at: conversation.updatedAt,
        },
        { onConflict: "id" }
      );

    if (legacyError) {
      console.warn("Unable to sync conversation metadata.", legacyError);
      return false;
    }

    return true;
  }

  if (error) {
    console.warn("Unable to sync conversation metadata.", error);
    return false;
  }

  return true;
}

export async function upsertConversation(
  userId: string,
  conversation: CloudConversation
): Promise<boolean> {
  if (!supabase) return false;

  const baseRow = {
    id: conversation.id,
    user_id: userId,
    title: conversation.title,
    preview: conversation.preview,
    pinned: Boolean(conversation.pinned),
    created_at: conversation.createdAt,
    updated_at: conversation.updatedAt,
  };

  // Try with folder/tags first (migration 20261122 applied) plus
  // branch provenance (migration 0019). If the columns do not exist
  // yet, PostgREST reports the missing column and we retry with the
  // base row so sync keeps working. Forked_from / forked_at_message_id
  // are known-only columns: omit them when the caller never carried
  // them (undefined), or the upsert would wipe a stored forked_from
  // with null — the same guard syncConversationMeta uses for folder/tags.
  const { error: orgError } = await supabase
    .from("conversations")
    .upsert(
      {
        ...baseRow,
        folder: normalizeFolderName(conversation.folder),
        tags: normalizeTags(conversation.tags),
        ...(conversation.forkedFrom !== undefined
          ? { forked_from: conversation.forkedFrom }
          : {}),
        ...(conversation.forkedAtMessageId !== undefined
          ? { forked_at_message_id: conversation.forkedAtMessageId }
          : {}),
      },
      { onConflict: "id" }
    );

  if (!orgError) return true;

  const missingColumn =
    /folder|tags|forked|column/i.test(orgError.message ?? "") ||
    orgError.code === "PGRST204";

  if (!missingColumn) {
    console.warn("Unable to sync conversation.", orgError);
    return false;
  }

  const { error } = await supabase
    .from("conversations")
    .upsert(baseRow, { onConflict: "id" });

  if (error) {
    console.warn("Unable to sync conversation.", error);
    return false;
  }

  return true;
}

/**
 * Options for replaceMessages (Branch A, 2026-12-09): the sync
 * cannot tell "not loaded yet" from "the user deleted everything"
 * from the batch alone, so the caller must say what it knows.
 *
 * - `clearMessages`: the empty batch IS an intended clear (the
 *   caller holds a loaded, deliberately-emptied list). Without it
 *   an empty batch is a no-op — it must never delete cloud rows.
 * - `messagesLoaded`: the batch is the conversation's COMPLETE
 *   message set (fetched, or built locally from an empty start).
 *   When false the upsert still lands but the stale delete is
 *   skipped — rows the caller never saw must survive. Defaults to
 *   false (fail-closed, reliability 2026-12-10): an omitted flag
 *   must never delete rows the caller never saw. Callers holding a
 *   complete set pass `messagesLoaded: true` explicitly.
 */
export interface ReplaceMessagesOptions {
  clearMessages?: boolean;
  messagesLoaded?: boolean;
}

export async function replaceMessages(
  userId: string,
  conversation: CloudConversation,
  // Injectable so tests can pass a fake client; every live caller uses
  // the default (the real Supabase client). Making the imports in this
  // file explicit (`./client.ts`, `../chat-organization.ts`,
  // `./cloud-mapping.ts`) is what lets node --test import this module
  // at all — the old extensionless / `@/` imports cannot resolve
  // outside the Next.js bundler.
  db: SupabaseClient | null = supabase,
  options: ReplaceMessagesOptions = {}
): Promise<boolean> {
  if (!db) return false;

  // P0 fix (audit 2026-12-05 item 1): the old code deleted every cloud
  // message FIRST and then inserted — a failed insert left the
  // conversation permanently empty on reload (the live red banner
  // "Couldn't sync your chats to the cloud — retrying…" was that
  // failure surfacing). The new set is upserted FIRST (onConflict
  // "id" — messages.id is the primary key in the base schema, so
  // re-syncs are idempotent), and only then are the stale rows
  // removed. A failed insert now leaves the previous rows untouched; a failed
  // stale-delete leaves extra rows, never an empty conversation.
  // The debounced retry in ChatLayout (snapshot not marked synced on
  // false) re-attempts the whole sync, so both failure modes heal.
  let legacyOnly = false;

  if (conversation.messages.length === 0) {
    if (!options.clearMessages) {
      // Branch A: an empty batch without an explicit clear is
      // "not loaded", not "deleted" — a failed fetch used to
      // arrive here as [] and wipe the conversation. No-op: the
      // rows stay, and the next flush after a successful load
      // reconciles them.
      return true;
    }
    // Intended clear: nothing to insert, so deleting is the whole sync.
    const { error: deleteError } = await db
      .from("messages")
      .delete()
      .eq("conversation_id", conversation.id)
      .eq("user_id", userId);

    if (deleteError) {
      console.warn("Unable to clear cloud messages.", deleteError);
      return false;
    }
    return true;
  }

  // Insert with the migration-0002 + migration-0019 + migration-0020
  // + migration-0036 columns; on an older schema retry with the
  // legacy shape so the sync still lands. The legacy literal lists
  // ONLY the six base columns — it must never gain compare_prompt /
  // generated_image / pinned / follow_ups (or the 0002 columns): on
  // a deployment whose live apply has not run yet, the first insert
  // fails with PGRST204 and this retry is what keeps chat syncing
  // instead of failing the whole write.
  const insertFull = () =>
    db.from("messages").upsert(
      conversation.messages.map((message) =>
        toMessageInsertRow(message, conversation.id, userId)
      ),
      { onConflict: "id" }
    );

  const { error: insertError } = await insertFull();

  if (insertError && isMissingColumnError(insertError)) {
    // Q2 (Compare persistence, 2026-12-05): a PGRST204 here is most
    // often a stale PostgREST schema cache, not an old schema — the
    // cache reloads within seconds of the DDL NOTIFY. Retry the FULL
    // insert once after a short delay before falling back to the
    // legacy six columns: the old immediate fallback turned a
    // transient cache lag into permanent column loss (the legacy row
    // carries no compare_prompt / generated_image / pinned /
    // follow_ups, and the next reload stripped the in-memory
    // message too — Q0 §2: the stored row had pinned=true but
    // compare_prompt NULL).
    await new Promise((resolve) =>
      setTimeout(resolve, MESSAGE_FULL_INSERT_RETRY_DELAY_MS)
    );
    const { error: retryError } = await insertFull();

    if (!retryError) {
      // Full insert landed on retry — fall through to the stale
      // delete below.
    } else if (!isMissingColumnError(retryError)) {
      console.warn("Unable to sync cloud messages.", retryError);
      return false;
    } else {
      const { error: legacyError } = await db.from("messages").upsert(
        conversation.messages.map((message) => ({
          id: message.id,
          conversation_id: conversation.id,
          user_id: userId,
          role: message.role,
          content: message.content,
          created_at: message.createdAt,
        })),
        { onConflict: "id" }
      );

      if (legacyError) {
        console.error(
          "Unable to sync cloud messages, even with legacy columns.",
          legacyError
        );
        return false;
      }

      // The legacy insert landed but dropped the 0019/0020 columns —
      // that is silent data loss if the caller reports success, so
      // the sync still reports failure (console.error + false below).
      // The caller (ChatLayout flushCloudSync) surfaces a false
      // syncConversation as "Sync failed" in the footer (setSyncError
      // + setSyncFailed) and leaves the snapshot unmarked, so the
      // next flush retries the full insert and the columns land once
      // the schema cache has reloaded — instead of the loss being
      // baked in. The stale rows are still removed below: the legacy
      // rows ARE the new messages, so the conversation is not empty.
      console.error(
        "Cloud messages synced with legacy columns only — the new columns were dropped. The next sync will retry the full insert."
      );
      legacyOnly = true;
    }
  }

  if (insertError) {
    // A missing-column error was already handled above (delayed full
    // retry, then legacy fallback); reaching here with one means the
    // insert landed, so fall through to the stale delete. Any other
    // error means nothing was written — return before any delete.
    if (!isMissingColumnError(insertError)) {
      console.warn("Unable to sync cloud messages.", insertError);
      return false;
    }
  }

  // The insert landed (full or legacy) — only now remove the rows the
  // new set no longer contains. This runs ONLY after a successful
  // insert, so a failed insert can never empty the conversation.
  // Branch A: only when the caller holds the COMPLETE set. A partial
  // batch (a send appended to messages that were never loaded) must
  // upsert its rows and leave the unseen ones alone — the next flush
  // after a successful load reconciles them. Reliability (2026-12-10):
  // fail-closed — an omitted flag is treated as "not loaded".
  if (options.messagesLoaded !== true) {
    return !legacyOnly;
  }

  const { data: existingRows, error: selectError } = await db
    .from("messages")
    .select("id")
    .eq("conversation_id", conversation.id)
    .eq("user_id", userId);

  if (selectError || !existingRows) {
    console.warn("Unable to list cloud messages for cleanup.", selectError);
    return false;
  }

  const newIds = new Set(conversation.messages.map((message) => message.id));
  const staleIds = (
    existingRows as unknown as Array<{ id: string }>
  )
    .map((row) => row.id)
    .filter((id) => !newIds.has(id));

  for (let i = 0; i < staleIds.length; i += 50) {
    const chunk = staleIds.slice(i, i + 50);
    const { error: staleError } = await db
      .from("messages")
      .delete()
      .eq("conversation_id", conversation.id)
      .eq("user_id", userId)
      .in("id", chunk);

    if (staleError) {
      console.warn("Unable to remove stale cloud messages.", staleError);
      return false;
    }
  }

  return !legacyOnly;
}

/**
 * Keepalive cap for one request body (A2 item 30). A keepalive
 * fetch is limited to 64 KiB by the Fetch spec; 60_000 leaves
 * headroom for headers. Anything bigger returns false and the
 * caller falls back to the normal supabase-js flush.
 */
const KEEPALIVE_MAX_BODY_BYTES = 60_000;

/**
 * Options for the keepalive chat flush (A2 item 30). Everything
 * defaults to the live configuration (env vars + this session's
 * token); the fields exist so tests can pin the call path with a
 * stub fetch instead of a real Supabase project.
 */
export interface ConversationKeepaliveOptions {
  /** Supabase project URL (default: NEXT_PUBLIC_SUPABASE_URL). */
  supabaseUrl?: string;
  /** Supabase anon key (default: NEXT_PUBLIC_SUPABASE_ANON_KEY). */
  supabaseAnonKey?: string;
  /** Signed-in user's access token (default: this session's token). */
  accessToken?: string;
  /** Injectable fetch (tests pin the call path with a stub). */
  fetchImpl?: typeof fetch;
  /**
   * Branch A: the empty-messages case is an intended clear ONLY
   * when the caller says so (same rule as replaceMessages).
   */
  clearMessages?: boolean;
  /**
   * Branch A: the batch is the conversation's complete message
   * set. When false the message upsert lands but the stale
   * `not.in` delete is skipped, so unseen rows survive.
   * Reliability (2026-12-10): fail-closed — an omitted flag is
   * treated as "not loaded". Callers holding a complete set pass
   * `messagesLoaded: true` explicitly.
   */
  messagesLoaded?: boolean;
}

/**
 * Flush one conversation to the cloud with keepalive fetches
 * (A2 item 30): the same upsert-first order as replaceMessages —
 * conversation row, then message rows, then the stale rows the
 * new set no longer contains — but as raw REST calls with
 * `keepalive: true`, so the write can land after the tab closes.
 * The Supabase JS client's calls are plain async fetches with no
 * keepalive, so a tab closed mid-flush could drop the write; the
 * pagehide handler in ChatLayout tries this first and falls back
 * to the normal flush on any failure.
 *
 * `messages` mirrors flushCloudSync's branching: undefined means
 * metadata-only (row only, messages untouched); an empty array is
 * an intended clear ONLY when `options.clearMessages` is set — an
 * unmarked empty array leaves the message rows alone (Branch A).
 * No legacy-column retry here — a failure returns false
 * and the normal flush (which has the retry) heals it on the next
 * pass. Returns false when anything is missing (no env, no
 * token), when a body would exceed the keepalive limit, or when
 * any step does not land. Never throws.
 */
export async function sendConversationKeepalive(
  userId: string,
  conversation: CloudConversationMeta,
  messages: CloudMessage[] | undefined,
  options: ConversationKeepaliveOptions = {}
): Promise<boolean> {
  try {
    const supabaseUrl =
      options.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey =
      options.supabaseAnonKey ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) return false;
    const headers = await getAuthHeaders();
    const headerToken = headers.Authorization;
    const accessToken =
      options.accessToken ??
      (headerToken ? headerToken.replace(/^Bearer\s+/, "") : undefined);
    if (!accessToken) return false;
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    const base = supabaseUrl.replace(/\/+$/, "");
    const restHeaders: Record<string, string> = {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    };

    const conversationRow = {
      id: conversation.id,
      user_id: userId,
      title: conversation.title,
      preview: conversation.preview,
      pinned: Boolean(conversation.pinned),
      ...(conversation.folder !== undefined
        ? { folder: normalizeFolderName(conversation.folder) }
        : {}),
      ...(conversation.tags !== undefined
        ? { tags: normalizeTags(conversation.tags) }
        : {}),
      ...(conversation.forkedFrom !== undefined
        ? { forked_from: conversation.forkedFrom }
        : {}),
      ...(conversation.forkedAtMessageId !== undefined
        ? { forked_at_message_id: conversation.forkedAtMessageId }
        : {}),
      created_at: conversation.createdAt,
      updated_at: conversation.updatedAt,
    };
    const rowBody = JSON.stringify([conversationRow]);
    if (rowBody.length > KEEPALIVE_MAX_BODY_BYTES) return false;
    const rowResponse = await doFetch(
      `${base}/rest/v1/conversations?on_conflict=id`,
      {
        method: "POST",
        headers: restHeaders,
        body: rowBody,
        keepalive: true,
      }
    );
    if (!rowResponse.ok) return false;

    if (messages === undefined) return true;

    if (messages.length === 0) {
      if (!options.clearMessages) {
        // Branch A: unmarked empty batch — the row above is
        // upserted, but no message delete runs. The normal flush
        // reconciles once the messages are loaded.
        return true;
      }
      // Intended clear: delete every message row for the
      // conversation, like the empty case in replaceMessages.
      const clearResponse = await doFetch(
        `${base}/rest/v1/messages?conversation_id=eq.${encodeURIComponent(conversation.id)}&user_id=eq.${encodeURIComponent(userId)}`,
        { method: "DELETE", headers: restHeaders, keepalive: true }
      );
      return clearResponse.ok;
    }

    const messageRows = messages.map((message) =>
      toMessageInsertRow(message, conversation.id, userId)
    );
    const messagesBody = JSON.stringify(messageRows);
    if (messagesBody.length > KEEPALIVE_MAX_BODY_BYTES) return false;
    const messagesResponse = await doFetch(
      `${base}/rest/v1/messages?on_conflict=id`,
      {
        method: "POST",
        headers: restHeaders,
        body: messagesBody,
        keepalive: true,
      }
    );
    if (!messagesResponse.ok) return false;

    // Stale delete, same order as replaceMessages: only after the
    // upsert landed. PostgREST `not.in` deletes every row the new
    // set no longer contains without a list round-trip — but the
    // filter rides in the URL, so a list too long for a URL
    // returns false and the normal flush heals it instead.
    // Branch A: skip it when the caller does not hold the
    // complete set — unseen rows must survive a partial batch.
    // Reliability (2026-12-10): fail-closed — an omitted flag is
    // treated as "not loaded".
    if (options.messagesLoaded !== true) return true;

    const newIds = messages.map((message) => message.id).join(",");
    const deleteUrl =
      `${base}/rest/v1/messages?conversation_id=eq.${encodeURIComponent(conversation.id)}` +
      `&user_id=eq.${encodeURIComponent(userId)}&id=not.in.(${newIds})`;
    if (deleteUrl.length > 7000) return false;
    const deleteResponse = await doFetch(deleteUrl, {
      method: "DELETE",
      headers: restHeaders,
      keepalive: true,
    });
    return deleteResponse.ok;
  } catch {
    return false;
  }
}

/**
 * Manual post-migration probe (Q2, 2026-12-05) — NOT called from any
 * live path. After applying a migration that adds `messages` columns,
 * call this once (e.g. from a one-off script or the browser console
 * via an imported helper) to confirm PostgREST's schema cache
 * already knows the new columns before live use: it selects
 * compare_prompt / generated_image / pinned with limit 1, so it
 * reads at most one row and writes nothing. Returns true when the
 * cache knows the columns; false on PGRST204 means the cache is
 * still stale — wait a few seconds and probe again instead of
 * syncing. A stale cache at sync time is what the delayed full
 * retry in replaceMessages above now absorbs, but probing first is
 * cheaper than relying on the retry.
 */
export async function probeMessageColumns(): Promise<boolean> {
  if (!supabase) return false;

  const { error } = await supabase
    .from("messages")
    .select("compare_prompt, generated_image, pinned")
    .limit(1);

  if (!error) return true;
  if (isMissingColumnError(error)) return false;

  console.warn("Message-column probe failed.", error);
  return false;
}

export async function syncConversation(
  userId: string,
  conversation: CloudConversation,
  options: ReplaceMessagesOptions = {}
): Promise<boolean> {
  const upserted = await upsertConversation(userId, conversation);
  if (!upserted) return false;
  return replaceMessages(userId, conversation, undefined, options);
}

/**
 * P5 #6: delete with one retry, and report the outcome. The sync
 * effect keeps the id in knownCloudIdsRef on `false`, so a later
 * sync retries the delete instead of the row silently coming back.
 * `db` is injectable so tests can pass a fake client; every live
 * caller uses the default (the real Supabase client).
 */
export async function deleteCloudConversation(
  userId: string,
  conversationId: string,
  db: SupabaseClient | null = supabase
): Promise<boolean> {
  if (!db) return false;

  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await db
      .from("conversations")
      .delete()
      .eq("id", conversationId)
      .eq("user_id", userId);

    if (!error) return true;

    if (attempt === 0) continue;
    console.warn("Unable to delete cloud conversation.", error);
  }

  return false;
}

/**
 * Reliability (2026-12-10) — soft delete (migration 0037): a deleted
 * conversation is MARKED (`deleted_at`), not removed. The row — and
 * its messages, which stay in place because `messages` only cascades
 * on a hard row delete — survives for restore, and the permanent
 * purge (rows with `deleted_at` older than 30 days) is a separate
 * scheduled step, not this call. `fetchConversationList` filters
 * soft-deleted rows out, so a deleted chat never comes back on the
 * next sign-in.
 *
 * Transitional: until migration 0037 is applied live the `deleted_at`
 * column does not exist and the update fails with PGRST204. Fall
 * back to the hard delete in that case, so a delete still lands
 * instead of failing every sync — the behaviour is exactly today's
 * until the migration lands, and soft from then on. `db` is
 * injectable so tests can pass a fake client.
 */
export async function softDeleteCloudConversation(
  userId: string,
  conversationId: string,
  db: SupabaseClient | null = supabase
): Promise<boolean> {
  if (!db) return false;

  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await db
      .from("conversations")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", conversationId)
      .eq("user_id", userId);

    if (!error) return true;

    if (isMissingColumnError(error)) {
      // Migration 0037 not applied live yet — the column does not
      // exist. Fall back to the hard delete so the delete still
      // lands instead of failing every sync.
      console.warn(
        "Soft delete fell back to a hard delete: deleted_at is missing (migration 0037 not applied live yet).",
        error
      );
      return deleteCloudConversation(userId, conversationId, db);
    }

    if (attempt === 0) continue;
    console.warn("Unable to soft-delete cloud conversation.", error);
  }

  return false;
}

// ------------------------------------------------------------------ projects

function mapProjectRow(row: ProjectRow): CloudProject {
  return {
    id: row.id,
    name: row.name,
    framework: row.framework,
    files: Array.isArray(row.files) ? row.files : [],
    prompt: row.prompt,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function fetchProjects(
  userId: string
): Promise<CloudProject[] | null> {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from("projects")
    .select("id, name, framework, files, prompt, created_at, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });

  if (error || !data) {
    console.warn("Unable to load cloud projects.", error);
    return null;
  }

  return (data as ProjectRow[]).map(mapProjectRow);
}

export async function insertProject(
  userId: string,
  project: {
    name: string;
    framework: string;
    files: CloudProject["files"];
    prompt?: string;
  }
): Promise<CloudProject | null> {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from("projects")
    .insert({
      user_id: userId,
      name: project.name,
      framework: project.framework,
      files: project.files,
      prompt: project.prompt ?? null,
    })
    .select("id, name, framework, files, prompt, created_at, updated_at")
    .single();

  if (error || !data) {
    console.warn("Unable to save project to the cloud.", error);
    return null;
  }

  return mapProjectRow(data as ProjectRow);
}

export async function updateProject(
  userId: string,
  projectId: string,
  project: {
    name: string;
    framework: string;
    files: CloudProject["files"];
    prompt?: string;
  }
): Promise<boolean> {
  if (!supabase) return false;

  const { error } = await supabase
    .from("projects")
    .update({
      name: project.name,
      framework: project.framework,
      files: project.files,
      prompt: project.prompt ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", projectId)
    .eq("user_id", userId);

  if (error) {
    console.warn("Unable to update cloud project.", error);
    return false;
  }

  return true;
}

// ------------------------------------------------------------------ profiles

export async function fetchProfile(
  userId: string
): Promise<CloudProfile | null> {
  if (!supabase) return null;

  // Migration-0002 + 0022 columns first; retry without them on an
  // older schema. provider + created_at come from the 20261130
  // provider migration; a deployment without it hits the same
  // missing-column retry below. Before the 0022 live apply,
  // inferred_interests / interests_updated_at / personalisation_counts
  // read as null — the app shows the general set, never an error.
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "email, display_name, provider, created_at, custom_instructions, default_chat_mode, default_thinking, inferred_interests, interests_updated_at, personalisation_counts"
    )
    .eq("id", userId)
    .maybeSingle();

  if (!error) {
    return data ? mapProfileRow(data as ProfileRow) : null;
  }

  if (!isMissingColumnError(error)) return null;

  const legacy = await supabase
    .from("profiles")
    .select("email, display_name")
    .eq("id", userId)
    .maybeSingle();

  if (legacy.error || !legacy.data) return null;

  return mapProfileRow(legacy.data as ProfileRow);
}

export async function upsertProfile(
  userId: string,
  profile: CloudProfile
): Promise<boolean> {
  if (!supabase) return false;

  const baseRow = {
    id: userId,
    email: profile.email,
    display_name: profile.displayName,
    updated_at: new Date().toISOString(),
  };

  // Try with the migration-0002 + 0022 columns first; on an older
  // schema retry with the base row so the profile save still lands.
  //
  // Every optional column is written ONLY when the caller passed it:
  // this upsert is also called with a partial profile (settings
  // saves just `{ email, displayName }`), and writing `?? null` /
  // `?? "smart"` / `?? "fast"` for a column the caller never carried
  // would wipe the stored value on every display-name save — P0-1:
  // custom instructions came back NULL, and a stored "deep" mode /
  // thinking was silently reset to the default. (The DB columns
  // carry their own defaults, so a brand-new row still lands
  // 'smart' / 'fast' when the caller omits them.)
  // The targeted `updateProfilePersonalisation` below is the write
  // path for the personalisation columns; this upsert preserves
  // them when it does not carry them.
  const { error: extendedError } = await supabase
    .from("profiles")
    .upsert(
      {
        ...baseRow,
        ...(profile.customInstructions !== undefined
          ? { custom_instructions: profile.customInstructions }
          : {}),
        ...(profile.defaultChatMode !== undefined
          ? { default_chat_mode: profile.defaultChatMode }
          : {}),
        ...(profile.defaultThinking !== undefined
          ? { default_thinking: profile.defaultThinking }
          : {}),
        ...(profile.inferredInterests !== undefined
          ? { inferred_interests: profile.inferredInterests }
          : {}),
        ...(profile.interestsUpdatedAt !== undefined
          ? { interests_updated_at: profile.interestsUpdatedAt }
          : {}),
        ...(profile.personalisationCounts !== undefined
          ? { personalisation_counts: profile.personalisationCounts }
          : {}),
      },
      { onConflict: "id" }
    );

  if (!extendedError) return true;

  if (!isMissingColumnError(extendedError)) {
    console.warn("Unable to save profile.", extendedError);
    return false;
  }

  const { error } = await supabase
    .from("profiles")
    .upsert(baseRow, { onConflict: "id" });

  if (error) {
    console.warn("Unable to save profile.", error);
    return false;
  }

  return true;
}

/**
 * Targeted personalisation write (P3) — updates ONLY the migration-0022
 * columns on the caller's own profile row, without touching any other
 * profile field.
 *
 * The full `upsertProfile` is wrong for this: it is called with partial
 * profiles (settings saves just `{ email, displayName }`), so writing
 * the personalisation columns through it would either wipe them
 * (`?? null`) or need the caller to re-supply values it never loaded.
 * This updater takes exactly the columns to change — a key left out is
 * left alone, a key set to null clears that column (Clear).
 *
 * Tolerant by design: when Supabase is unconfigured, the row does not
 * exist, or the 0022 columns are not applied live yet, it returns
 * false and logs nothing the user must act on — callers treat false
 * as "kept local only", never as an error surface. (An `.update()` on
 * a missing row succeeds with zero rows matched, so a false here
 * means the write really did not land.)
 */
export async function updateProfilePersonalisation(
  userId: string,
  patch: {
    inferredInterests?: string[] | null;
    interestsUpdatedAt?: string | null;
    personalisationCounts?: ProfilePersonalisationCounts | null;
  }
): Promise<boolean> {
  if (!supabase) return false;

  const row: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.inferredInterests !== undefined) {
    row.inferred_interests = patch.inferredInterests;
  }
  if (patch.interestsUpdatedAt !== undefined) {
    row.interests_updated_at = patch.interestsUpdatedAt;
  }
  if (patch.personalisationCounts !== undefined) {
    row.personalisation_counts = patch.personalisationCounts;
  }

  const { error } = await supabase
    .from("profiles")
    .update(row)
    .eq("id", userId);

  if (!error) return true;

  if (isMissingColumnError(error)) return false;

  console.warn("Unable to save personalisation data.", error);
  return false;
}
