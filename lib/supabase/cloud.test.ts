import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  replaceMessages,
  sendConversationKeepalive,
  softDeleteCloudConversation,
  type CloudConversation,
} from "./cloud.ts";
import type { SupabaseClient } from "@supabase/supabase-js";

// P3 folders/tags/search (2026-12-01): the organisation UI only works
// if folder/tags/messages actually flow — the list query must select
// them, the meta-only sync must upsert them without ever writing a
// null it did not mean, and the sidebar signature must rebuild when
// any of them change.
//
// No jsdom/bundler in this suite. cloud.ts used to be unimportable
// under node --experimental-strip-types (extensionless "./client"
// import + "@/..." alias), so the P3/Q2 tests below pin the mechanism
// in source. The P0 fix (audit 2026-12-05 item 1) made the imports
// explicit (`./client.ts`, `../chat-organization.ts`,
// `./cloud-mapping.ts`), so cloud.ts IS importable now — and the P0
// tests at the end of this file are real behavioural tests against a
// fake in-memory client, not source pins. The live check (send, watch
// the sync banner, reload) remains the real proof.
//
// Slicing helper: assert inside one function body, not the whole
// file — upsertConversation legitimately writes folder/tags
// unconditionally (full path), while syncConversationMeta must not.
function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`);
  assert.ok(start !== -1, `${name} must exist`);
  const next = source.indexOf("export async function", start + 1);
  return next === -1 ? source.slice(start) : source.slice(start, next);
}

const cloud = readFileSync(new URL("./cloud.ts", import.meta.url), "utf8");
const chatLayout = readFileSync(
  new URL("../../components/chat/ChatLayout.tsx", import.meta.url),
  "utf8"
);
const chatSidebar = readFileSync(
  new URL("../../components/chat/ChatSidebar.tsx", import.meta.url),
  "utf8"
);

test("P3: fetchConversationList selects folder and tags", () => {
  const body = functionBody(cloud, "fetchConversationList");
  assert.ok(
    body.includes(
      `"id, title, preview, pinned, folder, tags, forked_from, forked_at_message_id, deleted_at, created_at, updated_at"`
    ),
    "list select must include folder, tags (P4: plus fork provenance) and deleted_at (reliability 0037)"
  );
  assert.ok(
    body.includes("folder: row.folder,"),
    "list mapping must pass the folder through"
  );
  assert.ok(
    body.includes("tags: row.tags,"),
    "list mapping must pass the tags through"
  );
  // Unchanged: pagination, ordering, null-on-error return.
  assert.ok(body.includes("range(0, limit - 1)"), "pagination untouched");
  assert.ok(
    body.includes(`.order("updated_at", { ascending: false })`),
    "ordering untouched"
  );
});

test("P1-18: fetchConversationList retries without the new columns on a missing-column error", () => {
  const body = functionBody(cloud, "fetchConversationList");
  assert.ok(
    body.includes("if (error && isMissingColumnError(error))"),
    "list must retry on a missing-column error, like fetchConversationMessages"
  );
  assert.ok(
    body.includes(
      `"id, title, preview, pinned, created_at, updated_at"`
    ),
    "legacy retry must drop folder/tags/fork columns"
  );
  // Unchanged: the full select still runs first, pagination and
  // ordering untouched, null-on-error return kept.
  assert.ok(
    body.includes(
      `"id, title, preview, pinned, folder, tags, forked_from, forked_at_message_id, deleted_at, created_at, updated_at"`
    ),
    "list must still select the new columns first"
  );
});

test("P4 (0019): fetchConversationList selects and maps branch provenance", () => {
  const body = functionBody(cloud, "fetchConversationList");
  assert.ok(
    body.includes("forked_from, forked_at_message_id"),
    "list select must include the fork columns"
  );
  assert.ok(
    body.includes("forkedFrom: row.forked_from ?? undefined,"),
    "list mapping must pass forkedFrom through (null → undefined)"
  );
  assert.ok(
    body.includes("forkedAtMessageId: row.forked_at_message_id ?? undefined,"),
    "list mapping must pass forkedAtMessageId through"
  );
});

test("P4 (0019): upsertConversation writes fork provenance when known, omits it when unknown", () => {
  const body = functionBody(cloud, "upsertConversation");
  assert.ok(
    body.includes("conversation.forkedFrom !== undefined"),
    "upsert must guard forked_from on undefined"
  );
  assert.ok(
    body.includes("conversation.forkedAtMessageId !== undefined"),
    "upsert must guard forked_at_message_id on undefined"
  );
  assert.ok(
    body.includes("{ forked_from: conversation.forkedFrom }"),
    "upsert must write forked_from when known"
  );
  assert.ok(
    body.includes("{ forked_at_message_id: conversation.forkedAtMessageId }"),
    "upsert must write forked_at_message_id when known"
  );
  assert.ok(
    body.includes("/folder|tags|forked|column/i"),
    "missing-column retry must cover the fork columns"
  );
});

test("P3: CloudConversationMeta declares folder and tags", () => {
  // Scoped to the Meta interface body: the fuller CloudConversation
  // type already declares folder/tags, so a whole-file match would
  // pass on the old code. The list query returns Meta, not the full
  // type — this is the declaration that matters.
  const start = cloud.indexOf("export interface CloudConversationMeta");
  assert.ok(start !== -1, "CloudConversationMeta must exist");
  const body = cloud.slice(start, cloud.indexOf("}", start));
  assert.ok(
    body.includes("folder?: string | null;"),
    "meta type must declare folder"
  );
  assert.ok(
    body.includes("tags?: string[];"),
    "meta type must declare tags"
  );
});

test("P3: syncConversationMeta includes folder/tags when defined", () => {
  const body = functionBody(cloud, "syncConversationMeta");
  assert.ok(
    body.includes("{ folder: normalizeFolderName(conversation.folder) }"),
    "meta upsert must write the folder when defined"
  );
  assert.ok(
    body.includes("{ tags: normalizeTags(conversation.tags) }"),
    "meta upsert must write the tags when defined"
  );
});

test("P3: syncConversationMeta omits folder/tags when unknown (undefined)", () => {
  const body = functionBody(cloud, "syncConversationMeta");
  // The guard: only spread the columns in when the caller actually
  // carried them. Without it the meta path writes null/[] and wipes
  // an assignment the cloud already holds.
  assert.ok(
    body.includes("conversation.folder !== undefined"),
    "meta upsert must guard the folder column on undefined"
  );
  assert.ok(
    body.includes("conversation.tags !== undefined"),
    "meta upsert must guard the tags column on undefined"
  );
  // No unconditional write in the meta path: every folder/tags key in
  // this body sits inside a conditional spread.
  const bareFolder = body.match(/^\s*folder:/m);
  const bareTags = body.match(/^\s*tags:/m);
  assert.equal(
    bareFolder,
    null,
    "meta upsert must never write folder unconditionally"
  );
  assert.equal(
    bareTags,
    null,
    "meta upsert must never write tags unconditionally"
  );
});

test("P3: sidebar signature rebuilds on a folder/tag/message change", () => {
  // The signature is the sole useMemo dep for sidebarThreads, so a
  // field missing from it never rebuilds the sidebar array.
  assert.ok(
    chatLayout.includes("JSON.stringify(conversation.folder ?? null)"),
    "signature must cover folder"
  );
  assert.ok(
    chatLayout.includes("JSON.stringify(conversation.tags ?? [])"),
    "signature must cover tags"
  );
  assert.ok(
    chatLayout.includes(
      "hashMessages(messagesById[conversation.id] ?? [])"
    ),
    "signature must cover every loaded conversation's message text"
  );
  assert.ok(
    chatLayout.includes("`|msgs:${loadedFingerprints}`"),
    "signature must carry the joined message fingerprints"
  );
  assert.ok(
    chatLayout.includes("function hashMessages(messages: ChatMessage[])"),
    "message fingerprint helper must exist"
  );
  assert.ok(
    !chatLayout.includes("? 1 : 0}|${conversation.updatedAt}"),
    "old folder-less signature must be gone"
  );
});

test("P3: sidebarThreads pass folder, tags and the active messages through", () => {
  assert.ok(
    chatLayout.includes("folder: conversation.folder,"),
    "mapped threads must carry folder"
  );
  assert.ok(
    chatLayout.includes("tags: conversation.tags,"),
    "mapped threads must carry tags"
  );
  assert.ok(
    chatLayout.includes(
      "{ messages: messagesById[conversation.id] }"
    ),
    "mapped threads must carry a loaded conversation's messages"
  );
  assert.ok(
    chatLayout.includes("[sidebarSignature]"),
    "sidebarThreads must stay memoised on the signature alone"
  );
});

test("P3 (interim copy): empty-results text states the current search scope", () => {
  // INTERIM — revert to "Search covers titles, folders, tags and
  // message text." once the end-phase live check proves the data
  // flows (folder/tag chips render and filter, message-body search
  // finds a chat). Update this test when the copy reverts.
  assert.ok(
    chatSidebar.includes("Search covers titles and message text in loaded chats"),
    "empty-results copy must be the interim accurate text"
  );
  assert.ok(
    !chatSidebar.includes(
      "Search covers titles, folders, tags and message text."
    ),
    "old false copy must be gone until the live check proves it"
  );
});

test("P5 #6: deleteCloudConversation returns a boolean and retries once", () => {
  const body = functionBody(cloud, "deleteCloudConversation");
  assert.ok(
    body.includes("): Promise<boolean> {"),
    "the delete must report its outcome instead of returning void"
  );
  assert.ok(
    body.includes("for (let attempt = 0; attempt < 2; attempt++)"),
    "the delete must try twice (one retry) before giving up"
  );
  assert.ok(
    body.includes("if (!error) return true;"),
    "a successful delete must return true"
  );
  assert.ok(
    body.includes("return false;"),
    "a delete that fails twice must return false"
  );
  assert.ok(
    body.includes('console.warn("Unable to delete cloud conversation.", error);'),
    "the failure must still be logged"
  );
  assert.ok(
    body.includes("if (!db) return false;"),
    "no client must read as a failed delete, not a silent void (db is the injectable client, defaulting to supabase)"
  );
});

test("P5 #6: the sync effect retries a failed delete on the next sync", () => {
  // Reliability (2026-12-10): the flush delete loop soft-deletes
  // now (migration 0037) — the retry/outcome contract is unchanged,
  // only the callee changed.
  assert.ok(
    chatLayout.includes("const deleted = await softDeleteCloudConversation("),
    "the sync effect must read the delete outcome"
  );
  assert.ok(
    chatLayout.includes("if (deleted) {"),
    "knownCloudIdsRef must only forget the id on a successful delete"
  );
  assert.ok(
    chatLayout.includes("syncedSnapshotsRef.current.delete(knownId);"),
    "the snapshot must only be forgotten with the id"
  );
});

test("P0-1: upsertProfile omits custom instructions / mode / thinking when the caller did not supply them", () => {
  // The settings display-name save passes only { email, displayName }.
  // Writing `custom_instructions: profile.customInstructions ?? null`
  // NULLed the stored instructions on every save (silent data loss),
  // and `?? "smart"` / `?? "fast"` reset a stored "deep" mode /
  // thinking to the defaults. Like updateProfilePersonalisation, the
  // upsert must write these columns ONLY when the caller carried them.
  const body = functionBody(cloud, "upsertProfile");
  assert.ok(
    body.includes("profile.customInstructions !== undefined"),
    "upsert must guard custom_instructions on undefined"
  );
  assert.ok(
    body.includes("profile.defaultChatMode !== undefined"),
    "upsert must guard default_chat_mode on undefined"
  );
  assert.ok(
    body.includes("profile.defaultThinking !== undefined"),
    "upsert must guard default_thinking on undefined"
  );
  // No unconditional write in the upsert path: every one of these keys
  // sits inside a conditional spread (a bare `key:` line would be the
  // old wipe).
  assert.equal(
    body.match(/^\s*custom_instructions:/m),
    null,
    "upsert must never write custom_instructions unconditionally"
  );
  assert.equal(
    body.match(/^\s*default_chat_mode:/m),
    null,
    "upsert must never write default_chat_mode unconditionally"
  );
  assert.equal(
    body.match(/^\s*default_thinking:/m),
    null,
    "upsert must never write default_thinking unconditionally"
  );
  // Base row untouched: a display-name save still writes id/email/name.
  assert.ok(
    body.includes("display_name: profile.displayName,"),
    "display-name save must still write the name"
  );
});

test("P0-1: upsertProfile still writes supplied values (full save unchanged)", () => {
  // A caller that passes the fields must get exactly the old write:
  // supplied custom instructions / mode / thinking land as before,
  // and an explicit null still clears custom instructions.
  const body = functionBody(cloud, "upsertProfile");
  assert.ok(
    body.includes("{ custom_instructions: profile.customInstructions }"),
    "a supplied custom_instructions must still be written"
  );
  assert.ok(
    body.includes("{ default_chat_mode: profile.defaultChatMode }"),
    "a supplied default_chat_mode must still be written"
  );
  assert.ok(
    body.includes("{ default_thinking: profile.defaultThinking }"),
    "a supplied default_thinking must still be written"
  );
});

test("P2-36: syncConversationMeta retries without folder/tags on a missing-column error", () => {
  const body = functionBody(cloud, "syncConversationMeta");  // Same legacy retry as fetchConversationList /
  // fetchConversationMessages: the first upsert carries folder/tags,
  // the retry drops them so the meta sync still lands on a deployment
  // whose live apply predates migration 0012.
  assert.ok(
    body.includes("if (error && isMissingColumnError(error))"),
    "meta sync must retry on a missing-column error"
  );
  const retryAt = body.indexOf("if (error && isMissingColumnError(error))");
  const retryBlock = body.slice(retryAt);
  assert.ok(
    retryBlock.includes('.from("conversations")'),
    "the retry must upsert the conversations row again"
  );
  assert.ok(
    retryBlock.includes("Unable to sync conversation metadata."),
    "a failed retry must still warn and return false"
  );
  // The legacy retry row must not carry the new columns — otherwise
  // it fails with the same PGRST204 and the retry is pointless.
  const legacyUpsert = retryBlock.indexOf(".upsert(");
  const legacyRow = retryBlock.slice(legacyUpsert, legacyUpsert + 600);
  assert.ok(
    !legacyRow.includes("folder:"),
    "legacy retry must not write folder"
  );
  assert.ok(
    !legacyRow.includes("tags:"),
    "legacy retry must not write tags"
  );
  // Unchanged: the full upsert still runs first with folder/tags
  // when defined, and a non-column error still warns + returns false.
  assert.ok(
    body.includes("{ folder: normalizeFolderName(conversation.folder) }"),
    "first upsert must still write the folder when defined"
  );
  assert.ok(
    body.includes("{ tags: normalizeTags(conversation.tags) }"),
    "first upsert must still write the tags when defined"
  );
  const firstUpsert = body.indexOf(".upsert(");
  assert.ok(
    firstUpsert > -1 && firstUpsert < retryAt,
    "the full upsert must run before the legacy retry"
  );
});

test("Q2 (Compare persistence): replaceMessages retries the FULL insert once after a delay on PGRST204 before the legacy fallback", () => {
  // Q0 §2: a PGRST204 right after a migration apply is usually a
  // stale PostgREST schema cache, not an old schema. The old code
  // fell back to the legacy six columns immediately, which wrote a
  // row with compare_prompt NULL and baked the loss in permanently
  // (the stored QA row had pinned=true but compare_prompt NULL).
  // cloud.ts is not importable under node --test (see the header),
  // so — P3 precedent — pin the retry shape in source. A true
  // behavioural mock-client test is not possible without
  // restructuring cloud.ts's extensionless "./client" import, which
  // is out of scope for this fix.
  const body = functionBody(cloud, "replaceMessages");

  // The delay: 2–5 s per Q0 §2 "Exact fix". The constant is
  // module-level (next to MESSAGE_COLUMNS), so read it from the
  // whole file; the setTimeout use is asserted in the body below.
  const delayMatch = cloud.match(
    /MESSAGE_FULL_INSERT_RETRY_DELAY_MS\s*=\s*(\d+)/
  );
  assert.ok(delayMatch, "the full-insert retry delay must be defined");
  const delayMs = Number(delayMatch[1]);
  assert.ok(
    delayMs >= 2000 && delayMs <= 5000,
    `retry delay must be 2–5 s, got ${delayMs} ms`
  );
  assert.ok(
    body.includes("setTimeout(resolve, MESSAGE_FULL_INSERT_RETRY_DELAY_MS)"),
    "the retry must wait the delay before re-attempting"
  );

  // The full insert is attempted twice (initial + one retry), and
  // both attempts use the full column set via toMessageInsertRow.
  const fullAttempts = body.match(/await insertFull\(\)/g) ?? [];
  assert.equal(
    fullAttempts.length,
    2,
    "the full insert must run exactly twice (initial + one retry)"
  );
  assert.ok(
    body.includes("toMessageInsertRow(message, conversation.id, userId)"),
    "the full insert must carry the new columns via toMessageInsertRow"
  );

  // Ordering: the delayed full retry runs BEFORE the legacy
  // fallback — the legacy insert must be the last resort, not the
  // first response to a missing-column error.
  const retryAt = body.indexOf("const { error: retryError }");
  const legacyAt = body.indexOf("const { error: legacyError }");
  assert.ok(retryAt !== -1, "the full retry must exist");
  assert.ok(legacyAt !== -1, "the legacy fallback must still exist");
  assert.ok(
    retryAt < legacyAt,
    "the full retry must run before the legacy fallback"
  );
  const delayAt = body.indexOf("MESSAGE_FULL_INSERT_RETRY_DELAY_MS)");
  assert.ok(
    delayAt !== -1 && delayAt < retryAt,
    "the delay must come before the full retry"
  );

  // A retry that fails with a non-column error keeps the old
  // behaviour: warn + return false, no legacy fallback.
  const retryBlock = body.slice(retryAt, legacyAt);
  assert.ok(
    retryBlock.includes("if (!isMissingColumnError(retryError))"),
    "a non-column retry error must not fall through to legacy"
  );
  assert.ok(
    retryBlock.includes(
      'console.warn("Unable to sync cloud messages.", retryError);'
    ),
    "a non-column retry error must still warn"
  );
});

test("Q2 (Compare persistence): a legacy-only landing is surfaced, not reported as success", () => {
  // The legacy insert drops compare_prompt / generated_image /
  // pinned. Reporting true for it was the silent data loss: the
  // footer kept saying "Synced" while the columns were gone.
  // Returning false lets ChatLayout's flushCloudSync set syncError
  // ("Sync failed" in the footer) and retry the full sync on the
  // next flush, once the schema cache has reloaded.
  const body = functionBody(cloud, "replaceMessages");
  const legacyAt = body.indexOf("const { error: legacyError }");
  assert.ok(legacyAt !== -1, "the legacy fallback must exist");
  const legacyBlock = body.slice(legacyAt, body.indexOf("if (insertError) {"));
  assert.ok(
    legacyBlock.includes("console.error("),
    "a legacy-only landing must be logged as an error, not a warn"
  );
  assert.ok(
    legacyBlock.includes("return false;"),
    "a legacy-only landing must report failure"
  );
  assert.equal(
    legacyBlock.includes("return true;"),
    false,
    "a legacy-only landing must never report success"
  );
  // The legacy failure itself is also an error now, not a warn.
  // NOTE (audit-fix P0, 2026-12-05): the expected indent below is 10
  // spaces, not 8 — the P0 insert-then-delete fix nests the legacy
  // fallback one level deeper (inside the retry-error `else`), so the
  // message line moved right by two spaces. The logged message and
  // the error behaviour are unchanged; only the nesting moved.
  assert.ok(
    legacyBlock.includes(
      'console.error(\n          "Unable to sync cloud messages, even with legacy columns.",'
    ),
    "a failed legacy insert must be logged as an error"
  );
  // The caller-side wiring: a false syncConversation surfaces in
  // the footer (ChatLayout flushCloudSync, P1-19 path).
  assert.ok(
    chatLayout.includes('setSyncError(\n                "Couldn\'t sync your chats to the cloud — retrying…"'),
    "a failed sync must set syncError so the footer shows Sync failed"
  );
});

test("Q2 (Compare persistence): probeMessageColumns is a manual post-migration probe, never a live-path call", () => {
  // After a migration apply, probe the new columns (or the schema
  // cache may still be stale at first sync). The probe must stay
  // manual: no live path may call it automatically.
  assert.ok(
    cloud.includes("export async function probeMessageColumns(): Promise<boolean>"),
    "the probe helper must exist"
  );
  const body = functionBody(cloud, "probeMessageColumns");
  assert.ok(
    body.includes('.select("compare_prompt, generated_image, pinned")'),
    "the probe must select the new columns"
  );
  assert.ok(
    body.includes(".limit(1)"),
    "the probe must read at most one row and write nothing"
  );
  assert.ok(
    body.includes("if (isMissingColumnError(error)) return false;"),
    "a PGRST204 probe must read as a stale cache, not an error"
  );
  assert.ok(
    cloud.includes("NOT called from any"),
    "the probe must be documented as manual-only"
  );
  // No live path calls it: the only occurrence in cloud.ts is the
  // definition, and ChatLayout never references it.
  assert.equal(
    (cloud.match(/probeMessageColumns/g) ?? []).length,
    1,
    "probeMessageColumns must appear only in its own definition"
  );
  assert.equal(
    chatLayout.includes("probeMessageColumns"),
    false,
    "ChatLayout must not call the probe automatically"
  );
});

// ------------------------------------------------------------------
// P0 (audit 2026-12-05 item 1): replaceMessages must never wipe a
// conversation. The old code deleted every cloud message FIRST and
// then inserted — a failed insert left the conversation permanently
// empty on reload. The fix upserts first (onConflict "id") and only
// then deletes the stale rows. These are BEHAVIOURAL tests: they run
// replaceMessages against a fake in-memory messages table and assert
// on the table's contents, not on source text. The fake implements
// only the query-builder surface replaceMessages uses (select /
// upsert / delete / eq / in, thenable so `await` works).
// ------------------------------------------------------------------

type FakeRow = Record<string, unknown>;

interface FakeDbOptions {
  /** Errors returned by successive upsert calls (one shifted per call). */
  upsertErrors?: unknown[];
  /** Errors returned by successive update calls (one shifted per call). */
  updateErrors?: unknown[];
  failSelect?: boolean;
  failDelete?: boolean;
  /** Seed rows for the fake `conversations` table (soft-delete tests). */
  conversations?: FakeRow[];
}

interface FakeDbInternals {
  store: Map<string, FakeRow>;
  convStore: Map<string, FakeRow>;
  calls: string[];
  upsertOptions: Array<Record<string, unknown> | undefined>;
  upsertErrors: unknown[];
  updateErrors: unknown[];
  failSelect: boolean;
  failDelete: boolean;
}

class FakeQueryBuilder {
  private readonly db: FakeDbInternals;
  private readonly table: string;
  private op: "select" | "upsert" | "update" | "delete" | null = null;
  private eqFilters: Array<{ column: string; value: unknown }> = [];
  private inFilter: { column: string; values: unknown[] } | null = null;
  private upsertRows: FakeRow[] = [];
  private updateValues: FakeRow = {};
  private options: Record<string, unknown> | undefined;

  constructor(db: FakeDbInternals, table: string) {
    this.db = db;
    this.table = table;
  }

  select(): this {
    this.op = "select";
    return this;
  }

  upsert(rows: FakeRow[], options?: Record<string, unknown>): this {
    this.op = "upsert";
    this.upsertRows = rows;
    this.options = options;
    return this;
  }

  update(values: FakeRow): this {
    this.op = "update";
    this.updateValues = values;
    return this;
  }

  delete(): this {
    this.op = "delete";
    return this;
  }

  eq(column: string, value: unknown): this {
    this.eqFilters.push({ column, value });
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.inFilter = { column, values };
    return this;
  }

  then(
    onfulfilled?: (
      value: { data: unknown; error: unknown }
    ) => unknown,
    onrejected?: (reason: unknown) => unknown
  ): Promise<unknown> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }

  private execute(): { data: unknown; error: unknown } {
    if (this.op === "select") {
      this.db.calls.push("select");
      if (this.db.failSelect) {
        return { data: null, error: { message: "select boom" } };
      }
      const rows = [...this.db.store.values()].filter((row) =>
        this.eqFilters.every((filter) => row[filter.column] === filter.value)
      );
      // The live code selects only "id" for the stale-row cleanup.
      return { data: rows.map((row) => ({ id: row.id })), error: null };
    }

    if (this.op === "upsert") {
      this.db.calls.push("upsert");
      this.db.upsertOptions.push(this.options);
      const err = this.db.upsertErrors.shift();
      if (err !== undefined && err !== null) {
        return { data: null, error: err };
      }
      for (const row of this.upsertRows) {
        this.db.store.set(String(row.id), { ...row });
      }
      return { data: this.upsertRows, error: null };
    }

    if (this.op === "update") {
      this.db.calls.push("update");
      const err = this.db.updateErrors.shift();
      if (err !== undefined && err !== null) {
        return { data: null, error: err };
      }
      const store =
        this.table === "conversations" ? this.db.convStore : this.db.store;
      for (const [id, row] of [...store.entries()]) {
        const matchesEq = this.eqFilters.every(
          (filter) => row[filter.column] === filter.value
        );
        if (matchesEq) store.set(id, { ...row, ...this.updateValues });
      }
      return { data: [], error: null };
    }

    if (this.op === "delete") {
      this.db.calls.push("delete");
      if (this.db.failDelete) {
        return { data: null, error: { message: "delete boom" } };
      }
      const store =
        this.table === "conversations" ? this.db.convStore : this.db.store;
      for (const [id, row] of [...store.entries()]) {
        const matchesEq = this.eqFilters.every(
          (filter) => row[filter.column] === filter.value
        );
        const matchesIn =
          this.inFilter === null ||
          this.inFilter.values.includes(row[this.inFilter.column]);
        if (matchesEq && matchesIn) store.delete(id);
      }
      return { data: [], error: null };
    }

    throw new Error("FakeQueryBuilder executed with no operation");
  }
}

function createFakeDb(seed: FakeRow[], options: FakeDbOptions = {}): {
  client: SupabaseClient;
  store: Map<string, FakeRow>;
  convStore: Map<string, FakeRow>;
  calls: string[];
  upsertOptions: Array<Record<string, unknown> | undefined>;
} {
  const internals: FakeDbInternals = {
    store: new Map(seed.map((row) => [String(row.id), { ...row }])),
    convStore: new Map(
      (options.conversations ?? []).map((row) => [String(row.id), { ...row }])
    ),
    calls: [],
    upsertOptions: [],
    upsertErrors: [...(options.upsertErrors ?? [])],
    updateErrors: [...(options.updateErrors ?? [])],
    failSelect: options.failSelect ?? false,
    failDelete: options.failDelete ?? false,
  };
  const client = {
    from(table: string): FakeQueryBuilder {
      assert.ok(
        table === "messages" || table === "conversations",
        `fake supports messages/conversations, got ${table}`
      );
      return new FakeQueryBuilder(internals, table);
    },
  };
  return {
    client: client as unknown as SupabaseClient,
    store: internals.store,
    convStore: internals.convStore,
    calls: internals.calls,
    upsertOptions: internals.upsertOptions,
  };
}

function storedMessage(
  id: string,
  role: "user" | "assistant",
  content: string
): FakeRow {
  return {
    id,
    conversation_id: "conv-1",
    user_id: "user-1",
    role,
    content,
    created_at: "2026-12-05T00:00:00.000Z",
  };
}

function makeConversation(
  messages: Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    comparePrompt?: string;
  }>
): CloudConversation {
  return {
    id: "conv-1",
    title: "t",
    preview: "p",
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
    messages: messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt: "2026-12-05T00:00:00.000Z",
      ...(message.comparePrompt !== undefined
        ? { comparePrompt: message.comparePrompt }
        : {}),
    })),
  };
}

test("P0 (audit item 1): a failed insert leaves the stored conversation intact — no delete runs", async () => {
  // The exact live failure: the insert errors (non-column error, so
  // no legacy retry) after the old code had already deleted. The
  // conversation must survive byte-identical, and no delete may run
  // at all before the insert succeeds.
  const seed = [
    storedMessage("m1", "user", "hello"),
    storedMessage("m2", "assistant", "hi there"),
  ];
  const fake = createFakeDb(seed, {
    upsertErrors: [{ message: "boom", code: "23505" }],
  });
  const result = await replaceMessages(
    "user-1",
    makeConversation([
      { id: "m3", role: "user", content: "audit test one" },
      { id: "m4", role: "assistant", content: "a reply" },
    ]),
    fake.client
  );

  assert.equal(result, false, "a failed insert must report failure");
  assert.deepEqual(
    [...fake.store.values()],
    seed,
    "the stored rows must be untouched by a failed insert"
  );
  assert.deepEqual(
    fake.calls,
    ["upsert"],
    "only the failed upsert may run — no select, no delete"
  );
  assert.equal(
    fake.calls.includes("delete"),
    false,
    "no delete may run before a successful insert"
  );
});

test("P0: a successful sync upserts first, then deletes only the stale rows", async () => {
  const fake = createFakeDb([
    storedMessage("a", "user", "old a"),
    storedMessage("b", "assistant", "old b"),
    storedMessage("c", "user", "old c"),
  ]);
  const result = await replaceMessages(
    "user-1",
    makeConversation([
      { id: "b", role: "assistant", content: "new b" },
      { id: "d", role: "user", content: "new d" },
    ]),
    fake.client,
    // Reliability (2026-12-10) — B2: the default is fail-closed now;
    // this complete batch says so explicitly.
    { messagesLoaded: true }
  );

  assert.equal(result, true);
  assert.deepEqual(
    fake.calls,
    ["upsert", "select", "delete"],
    "the stale delete must run after the upsert, never before it"
  );
  assert.deepEqual(
    fake.upsertOptions,
    [{ onConflict: "id" }],
    "the upsert must be idempotent on the message id"
  );
  assert.deepEqual(
    [...fake.store.keys()].sort(),
    ["b", "d"],
    "only the stale rows (a, c) are removed"
  );
  assert.equal(fake.store.get("b")?.content, "new b");
});

test("P0: a failed stale-delete keeps the new messages and reports failure", async () => {
  const fake = createFakeDb([storedMessage("a", "user", "old a")], {
    failDelete: true,
  });
  const result = await replaceMessages(
    "user-1",
    makeConversation([{ id: "b", role: "user", content: "new b" }]),
    fake.client,
    // Reliability (2026-12-10) — B2: the default is fail-closed now;
    // this complete batch says so explicitly.
    { messagesLoaded: true }
  );

  assert.equal(result, false, "the incomplete sync must report failure");
  assert.deepEqual(
    [...fake.store.keys()].sort(),
    ["a", "b"],
    "the new message is stored; the stale row lingers for the retry"
  );
  assert.deepEqual(fake.calls, ["upsert", "select", "delete"]);
});

test("P0: a failed id listing keeps the new messages and never deletes", async () => {
  const fake = createFakeDb([storedMessage("a", "user", "old a")], {
    failSelect: true,
  });
  const result = await replaceMessages(
    "user-1",
    makeConversation([{ id: "b", role: "user", content: "new b" }]),
    fake.client,
    // Reliability (2026-12-10) — B2: the default is fail-closed now;
    // this complete batch says so explicitly.
    { messagesLoaded: true }
  );

  assert.equal(result, false);
  assert.deepEqual(
    [...fake.store.keys()].sort(),
    ["a", "b"],
    "the new message is stored even when the cleanup listing fails"
  );
  assert.equal(
    fake.calls.includes("delete"),
    false,
    "no delete may run when the stale set is unknown"
  );
});

test("Branch A: an empty message list WITHOUT clearMessages never deletes (reverses the old P0 pin)", async () => {
  // The old pin ("an empty message list still clears the conversation")
  // is exactly the bug: a failed fetch arrived here as [] and wiped
  // the conversation. An unmarked empty batch is "not loaded", not
  // "deleted" — it must be a no-op.
  const fake = createFakeDb([
    storedMessage("a", "user", "old a"),
    storedMessage("b", "assistant", "old b"),
  ]);
  const result = await replaceMessages(
    "user-1",
    makeConversation([]),
    fake.client
  );

  assert.equal(
    result,
    true,
    "an unmarked empty batch is a no-op, not a failure"
  );
  assert.deepEqual(
    [...fake.store.keys()].sort(),
    ["a", "b"],
    "no rows may be deleted without an explicit clear"
  );
  assert.deepEqual(
    fake.calls,
    [],
    "no query may run for an unmarked empty batch"
  );
});

test("Branch A: an empty message list WITH clearMessages deletes all rows (the intended clear)", async () => {
  const fake = createFakeDb([
    storedMessage("a", "user", "old a"),
    storedMessage("b", "assistant", "old b"),
  ]);
  const result = await replaceMessages(
    "user-1",
    makeConversation([]),
    fake.client,
    { clearMessages: true }
  );

  assert.equal(result, true);
  assert.equal(fake.store.size, 0, "the intended clear removes all rows");
  assert.deepEqual(fake.calls, ["delete"]);
});

test("Branch A: a partial batch (messagesLoaded false) upserts but never stale-deletes", async () => {
  // The D1 mechanism: a send appended to messages that were never
  // loaded produced a 2-message batch; the stale delete then removed
  // the real rows. A partial batch must land its rows and leave the
  // unseen ones alone — the next flush after a successful load
  // reconciles them.
  const fake = createFakeDb([
    storedMessage("a", "user", "old a"),
    storedMessage("b", "assistant", "old b"),
  ]);
  const result = await replaceMessages(
    "user-1",
    makeConversation([{ id: "c", role: "user", content: "new c" }]),
    fake.client,
    { messagesLoaded: false }
  );

  assert.equal(result, true);
  assert.deepEqual(
    [...fake.store.keys()].sort(),
    ["a", "b", "c"],
    "the unseen rows must survive a partial batch"
  );
  assert.deepEqual(
    fake.calls,
    ["upsert"],
    "no select/delete may run on a partial batch"
  );
});

test("Branch A: a complete batch (messagesLoaded true) still stale-deletes", async () => {
  const fake = createFakeDb([
    storedMessage("a", "user", "old a"),
    storedMessage("b", "assistant", "old b"),
  ]);
  const result = await replaceMessages(
    "user-1",
    makeConversation([{ id: "b", role: "assistant", content: "new b" }]),
    fake.client,
    { messagesLoaded: true }
  );

  assert.equal(result, true);
  assert.deepEqual([...fake.store.keys()].sort(), ["b"]);
  assert.deepEqual(fake.calls, ["upsert", "select", "delete"]);
});

test("P0: a legacy-only landing still removes stale rows but reports failure (Q2)", async () => {
  // Both full attempts fail with PGRST204 (stale schema cache), so
  // the legacy six-column insert lands. It drops compare_prompt, and
  // the sync still reports failure so the next flush retries the
  // full insert — but the conversation itself is intact, and the
  // stale row is gone. (Takes ~3 s: the delayed full retry.)
  const fake = createFakeDb([storedMessage("a", "user", "old a")], {
    upsertErrors: [
      { code: "PGRST204", message: "Could not find the column" },
      { code: "PGRST204", message: "Could not find the column" },
      null,
    ],
  });
  const result = await replaceMessages(
    "user-1",
    makeConversation([
      {
        id: "b",
        role: "assistant",
        content: "new b",
        comparePrompt: "compare me",
      },
    ]),
    fake.client,
    // Reliability (2026-12-10) — B2: the default is fail-closed now;
    // this complete batch says so explicitly.
    { messagesLoaded: true }
  );

  assert.equal(
    result,
    false,
    "a legacy-only landing must still report failure (Q2)"
  );
  assert.deepEqual(
    fake.calls,
    ["upsert", "upsert", "upsert", "select", "delete"],
    "full, delayed full retry, legacy, then the stale delete"
  );
  assert.deepEqual(
    [...fake.store.keys()],
    ["b"],
    "the stale row is removed even on a legacy landing"
  );
  assert.equal(
    "compare_prompt" in (fake.store.get("b") ?? {}),
    false,
    "the legacy row must not carry compare_prompt"
  );
});

// A2 item 30: the tab-close flush must survive the tab closing.
// The pagehide flush called the supabase-js sync, whose fetches
// carry no keepalive — a tab closed mid-flush could drop the
// write. sendConversationKeepalive mirrors replaceMessages'
// upsert-first order over raw REST calls with keepalive:true, so
// the write can land after the page goes away. Behavioural tests
// with a stub fetch (same pattern as the P2-5 counts keepalive
// tests): they assert on the calls made, not on source text.
interface KeepaliveCall {
  url: string;
  method: string;
  keepalive: boolean;
  body: string;
}

const KEEPALIVE_OPTS = {
  supabaseUrl: "https://example.supabase.co",
  supabaseAnonKey: "anon-key",
  accessToken: "user-token",
};

function stubKeepaliveFetch(
  calls: KeepaliveCall[],
  statusFor: (url: string) => number = () => 200
): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const record = (init ?? {}) as unknown as Record<string, unknown>;
    calls.push({
      url: String(url),
      method: String(record.method ?? "GET"),
      keepalive: record.keepalive === true,
      body: typeof record.body === "string" ? record.body : "",
    });
    return new Response(null, { status: statusFor(String(url)) });
  }) as typeof fetch;
}

test("A2 item 30: keepalive flush upserts the row, then the messages, then deletes only the stale rows", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([
    { id: "a", role: "user", content: "hi" },
    { id: "b", role: "assistant", content: "hello" },
  ]);
  const result = await sendConversationKeepalive("user-1", conv, conv.messages, {
    ...KEEPALIVE_OPTS,
    // Reliability (2026-12-10) — B2: the default is fail-closed now;
    // this complete batch says so explicitly.
    messagesLoaded: true,
    fetchImpl: stubKeepaliveFetch(calls),
  });

  assert.equal(result, true);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["POST", "POST", "DELETE"],
    "row upsert, message upsert, stale delete — in that order"
  );
  assert.ok(
    calls.every((call) => call.keepalive),
    "every call must carry keepalive:true, or the tab-close flush still dies with the page"
  );
  assert.ok(
    calls[0].url.includes("/rest/v1/conversations?on_conflict=id"),
    "the row upsert must target conversations with on_conflict=id"
  );
  assert.ok(
    JSON.parse(calls[0].body)[0].id === "conv-1",
    "the row body must carry the conversation"
  );
  assert.ok(
    calls[1].url.includes("/rest/v1/messages?on_conflict=id"),
    "the message upsert must target messages with on_conflict=id"
  );
  assert.deepEqual(
    JSON.parse(calls[1].body).map(
      (row: Record<string, unknown>) => row.id
    ),
    ["a", "b"],
    "the message body must carry the new rows"
  );
  assert.ok(
    calls[2].url.includes("id=not.in.(a,b)"),
    "the stale delete must remove only rows outside the new set"
  );
});

test("A2 item 30: metadata-only keepalive upserts the row and touches no messages", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([
    { id: "a", role: "user", content: "hi" },
  ]);
  const result = await sendConversationKeepalive("user-1", conv, undefined, {
    ...KEEPALIVE_OPTS,
    fetchImpl: stubKeepaliveFetch(calls),
  });

  assert.equal(result, true);
  assert.equal(calls.length, 1, "row only — no message calls");
  assert.equal(calls[0].method, "POST");
  assert.ok(calls[0].url.includes("/rest/v1/conversations"));
});

test("Branch A: an unmarked empty message list never clears over keepalive (reverses the old pin)", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([]);
  const result = await sendConversationKeepalive("user-1", conv, [], {
    ...KEEPALIVE_OPTS,
    fetchImpl: stubKeepaliveFetch(calls),
  });

  assert.equal(result, true);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["POST"],
    "row upsert only — no clear without the explicit flag"
  );
});

test("Branch A: an empty message list WITH clearMessages clears over keepalive", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([]);
  const result = await sendConversationKeepalive("user-1", conv, [], {
    ...KEEPALIVE_OPTS,
    clearMessages: true,
    fetchImpl: stubKeepaliveFetch(calls),
  });

  assert.equal(result, true);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["POST", "DELETE"],
    "row upsert, then the clear"
  );
  assert.ok(
    !calls[1].url.includes("not.in"),
    "the clear must delete every message row, not a not.in subset"
  );
});

test("Branch A: a partial batch over keepalive upserts but skips the stale delete", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([
    { id: "a", role: "user", content: "hi" },
    { id: "b", role: "assistant", content: "hello" },
  ]);
  const result = await sendConversationKeepalive("user-1", conv, conv.messages, {
    ...KEEPALIVE_OPTS,
    messagesLoaded: false,
    fetchImpl: stubKeepaliveFetch(calls),
  });

  assert.equal(result, true);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["POST", "POST"],
    "row upsert, message upsert — no stale delete on a partial batch"
  );
});

test("A2 item 30: a failed message upsert reports false and runs no delete", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([
    { id: "a", role: "user", content: "hi" },
  ]);
  const result = await sendConversationKeepalive("user-1", conv, conv.messages, {
    ...KEEPALIVE_OPTS,
    fetchImpl: stubKeepaliveFetch(calls, (url) =>
      url.includes("/rest/v1/messages?on_conflict") ? 500 : 200
    ),
  });

  assert.equal(result, false, "a failed upsert must report failure");
  assert.deepEqual(
    calls.map((call) => call.method),
    ["POST", "POST"],
    "row upsert, failed message upsert — no stale delete after a failed insert"
  );
});

test("A2 item 30: an oversize message body returns false without sending the messages", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([
    { id: "a", role: "user", content: "x".repeat(70_000) },
  ]);
  const result = await sendConversationKeepalive("user-1", conv, conv.messages, {
    ...KEEPALIVE_OPTS,
    fetchImpl: stubKeepaliveFetch(calls),
  });

  assert.equal(
    result,
    false,
    "a body over the keepalive limit must bail so the caller falls back to the normal flush"
  );
  assert.deepEqual(
    calls.map((call) => call.method),
    ["POST"],
    "only the small row upsert fires — the oversize message body and the stale delete never go out"
  );
  assert.ok(
    calls[0].url.includes("/rest/v1/conversations"),
    "the one call must be the row upsert"
  );
});

test("A2 item 30: keepalive returns false with no Supabase config", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([
    { id: "a", role: "user", content: "hi" },
  ]);
  assert.equal(
    await sendConversationKeepalive("user-1", conv, conv.messages, {
      fetchImpl: stubKeepaliveFetch(calls),
    }),
    false
  );
  assert.equal(calls.length, 0, "no fetch without config");
});

// ------------------------------------------------------------------
// Reliability (2026-12-10): fail-closed messagesLoaded default (B2)
// and soft delete (migration 0037).
// ------------------------------------------------------------------

function storedConversation(id: string): FakeRow {
  return {
    id,
    user_id: "user-1",
    title: "Test chat",
    preview: "",
    pinned: false,
    created_at: "2026-12-05T00:00:00.000Z",
    updated_at: "2026-12-05T00:00:00.000Z",
  };
}

test("Reliability B2: an omitted messagesLoaded flag never stale-deletes", async () => {
  // The old default was true: any caller passing a partial batch
  // without options silently got delete behaviour. The default is
  // fail-closed now — the same batch must upsert and leave the
  // unseen rows alone until a caller says the set is complete.
  const fake = createFakeDb([
    storedMessage("a", "user", "old a"),
    storedMessage("b", "assistant", "old b"),
    storedMessage("c", "user", "old c"),
  ]);
  const result = await replaceMessages(
    "user-1",
    makeConversation([
      { id: "b", role: "assistant", content: "new b" },
      { id: "d", role: "user", content: "new d" },
    ]),
    fake.client
  );

  assert.equal(result, true);
  assert.deepEqual(
    fake.calls,
    ["upsert"],
    "no select, no delete — the caller never said the set was complete"
  );
  assert.deepEqual(
    [...fake.store.keys()].sort(),
    ["a", "b", "c", "d"],
    "the unseen rows survive an options-less sync"
  );
});

test("Reliability B2: keepalive with an omitted messagesLoaded flag skips the stale delete", async () => {
  const calls: KeepaliveCall[] = [];
  const conv = makeConversation([
    { id: "a", role: "user", content: "hi" },
    { id: "b", role: "assistant", content: "hello" },
  ]);
  const result = await sendConversationKeepalive("user-1", conv, conv.messages, {
    ...KEEPALIVE_OPTS,
    fetchImpl: stubKeepaliveFetch(calls),
  });

  assert.equal(result, true);
  assert.deepEqual(
    calls.map((call) => call.method),
    ["POST", "POST"],
    "row upsert, message upsert — no stale delete without an explicit complete flag"
  );
});

test("Reliability (soft delete): deleting marks deleted_at and keeps the row", async () => {
  const fake = createFakeDb([], {
    conversations: [storedConversation("conv-1")],
  });
  const result = await softDeleteCloudConversation(
    "user-1",
    "conv-1",
    fake.client
  );

  assert.equal(result, true);
  assert.equal(
    fake.convStore.has("conv-1"),
    true,
    "the row must survive a soft delete — that is the point"
  );
  assert.equal(
    typeof fake.convStore.get("conv-1")?.deleted_at,
    "string",
    "deleted_at must be stamped"
  );
  assert.deepEqual(
    fake.calls,
    ["update"],
    "a soft delete is one update, never a hard delete"
  );
});

test("Reliability (soft delete): a missing deleted_at column falls back to the hard delete", async () => {
  // Transitional: until migration 0037 is applied live, the update
  // fails with PGRST204. The delete must still land (today's
  // behaviour) instead of failing every sync.
  const fake = createFakeDb([], {
    conversations: [storedConversation("conv-1")],
    updateErrors: [
      { code: "PGRST204", message: "Could not find the column" },
    ],
  });
  const result = await softDeleteCloudConversation(
    "user-1",
    "conv-1",
    fake.client
  );

  assert.equal(result, true);
  assert.equal(
    fake.convStore.has("conv-1"),
    false,
    "the fallback hard delete must remove the row"
  );
  assert.deepEqual(fake.calls, ["update", "delete"]);
});

test("Reliability (soft delete): a transient update error retries once", async () => {
  const fake = createFakeDb([], {
    conversations: [storedConversation("conv-1")],
    updateErrors: [{ message: "boom" }, null],
  });
  const result = await softDeleteCloudConversation(
    "user-1",
    "conv-1",
    fake.client
  );

  assert.equal(result, true);
  assert.equal(
    typeof fake.convStore.get("conv-1")?.deleted_at,
    "string",
    "the retry must land the stamp"
  );
  assert.deepEqual(fake.calls, ["update", "update"]);
});

test("Reliability (soft delete): fetchConversationList drops soft-deleted rows", () => {
  const body = functionBody(cloud, "fetchConversationList");
  assert.ok(
    body.includes("deleted_at, created_at, updated_at"),
    "the list select must include deleted_at (migration 0037)"
  );
  assert.ok(
    body.includes(".filter((row) => !row.deleted_at)"),
    "soft-deleted rows must never reach the sidebar"
  );
});
