import { supabase } from "./client";
import { isMissingColumnError } from "./cloud-mapping";
import { isFunctionNotFoundError } from "./rpc-fallback";
import {
  filterAssistantTools,
  parseAssistantMode,
  validateAssistantInput,
  validateCustomInstructions,
  type AssistantRecord,
  type AssistantInput,
} from "@/lib/assistants";
import {
  isDismissedAssistantExpired,
  normalizeAssistantName,
} from "@/lib/generated-assistants";
import { MAX_FACT_CHARS, type MemoryRecord } from "@/lib/memory";

/**
 * Cloud persistence for custom assistants, memories and the minimal
 * global custom-instructions setting (lib/supabase/cloud.ts pattern).
 *
 * Every function no-ops safely when Supabase is not configured OR
 * when the SQL from supabase/migrations/0001_base.sql has not been applied yet
 * (missing table/column): it logs a warning and returns null/false,
 * so unconfigured and pre-migration deployments never break. Callers
 * treat null as "feature unavailable on this deployment", never as
 * an empty list the user can be misled by.
 */

interface AssistantRow {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  instructions: string;
  file_ids: unknown;
  tools_enabled: unknown;
  mode: string | null;
  is_public: boolean;
  share_token: string;
  /** 0024: absent on pre-migration rows — reads as user-created. */
  origin?: string;
  created_at: string;
  updated_at: string;
}

interface MemoryRow {
  id: string;
  user_id: string;
  fact: string;
  source_chat_id: string | null;
  confidence: number;
  created_at: string;
  updated_at: string;
}

function mapAssistantRow(row: AssistantRow): AssistantRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    description: row.description ?? "",
    instructions: row.instructions ?? "",
    fileIds: Array.isArray(row.file_ids)
      ? row.file_ids.filter((id): id is string => typeof id === "string")
      : [],
    toolsEnabled: filterAssistantTools(row.tools_enabled),
    mode: parseAssistantMode(row.mode),
    isPublic: row.is_public === true,
    shareToken: row.share_token,
    // 0024: only "generated" counts as generated — anything else
    // (including a missing column on pre-migration rows) is
    // user-created.
    origin: row.origin === "generated" ? "generated" : "user",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMemoryRow(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    fact: row.fact,
    sourceChatId: row.source_chat_id,
    confidence: Number(row.confidence ?? 0.5),
    createdAt: row.created_at,
  };
}

// --------------------------------------------------------------- reads
/**
 * Bound for every read in this file (10 s): a hung PostgREST request
 * resolves to null instead of hanging the caller forever. The Settings
 * load effect couples fetchMemories with fetchCustomInstructions in one
 * Promise.all, so a throw in either used to kill setMemories outright —
 * every read here now catches its own throw and returns null.
 */
const FETCH_TIMEOUT_MS = 10_000;

/**
 * 0024: the `origin` column does not exist until the migration is
 * applied live. Reads select it and retry without it on a
 * missing-column error (the user-templates pattern) — every row
 * reads as user-created until the apply, and nothing breaks.
 * Creates/updates never write origin (a created row is user-made by
 * definition; an update never changes it), so their selects stay on
 * the legacy list: a returned generated row reads as user-created
 * until the caller reloads, which the /assistants editor does.
 */
const ASSISTANT_COLUMNS =
  "id, owner_id, name, description, instructions, file_ids, tools_enabled, mode, is_public, share_token, created_at, updated_at, origin";
const ASSISTANT_COLUMNS_LEGACY =
  "id, owner_id, name, description, instructions, file_ids, tools_enabled, mode, is_public, share_token, created_at, updated_at";

function timeoutSignal(): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

// --------------------------------------------------------------- assistants

export async function fetchAssistants(
  userId: string
): Promise<AssistantRecord[] | null> {
  if (!supabase) return null;

  // Narrowed once here: `supabase` is a module binding, so a closure
  // cannot rely on the null check above — capture the narrowed value.
  const db = supabase;

  const { signal, cancel } = timeoutSignal();
  try {
    const runQuery = async (columns: string) =>
      db
        .from("assistants")
        .select(columns)
        .eq("owner_id", userId)
        .order("updated_at", { ascending: false })
        .abortSignal(signal);

    let { data, error } = await runQuery(ASSISTANT_COLUMNS);

    // 0024: until the migration is applied live the column does
    // not exist — retry without it so saved assistants still load.
    if (error && isMissingColumnError(error)) {
      ({ data, error } = await runQuery(ASSISTANT_COLUMNS_LEGACY));
    }

    if (error || !data) {
      console.warn("Unable to load assistants.", error?.code, error);
      return null;
    }

    return (data as unknown as AssistantRow[]).map(mapAssistantRow);
  } catch (caught) {
    // Network throw or the 10 s abort: null means "unavailable",
    // never an empty list the caller could mistake for "none".
    console.warn("Unable to load assistants.", caught);
    return null;
  } finally {
    cancel();
  }
}

export async function createAssistant(
  userId: string,
  input: AssistantInput
): Promise<AssistantRecord | null> {
  if (!supabase) return null;

  const validated = validateAssistantInput(input);
  if (!validated.ok || !validated.value) return null;

  const { data, error } = await supabase
    .from("assistants")
    .insert({
      owner_id: userId,
      name: validated.value.name,
      description: validated.value.description,
      instructions: validated.value.instructions,
      file_ids: validated.value.fileIds,
      tools_enabled: validated.value.toolsEnabled,
      mode: validated.value.mode,
      is_public: validated.value.isPublic,
    })
    .select(ASSISTANT_COLUMNS_LEGACY)
    .single();

  if (error || !data) {
    console.warn("Unable to save assistant.", error);
    return null;
  }

  return mapAssistantRow(data as AssistantRow);
}

export async function updateAssistant(
  userId: string,
  id: string,
  input: AssistantInput
): Promise<AssistantRecord | null> {
  if (!supabase) return null;

  const validated = validateAssistantInput(input);
  if (!validated.ok || !validated.value) return null;

  const { data, error } = await supabase
    .from("assistants")
    .update({
      name: validated.value.name,
      description: validated.value.description,
      instructions: validated.value.instructions,
      file_ids: validated.value.fileIds,
      tools_enabled: validated.value.toolsEnabled,
      mode: validated.value.mode,
      is_public: validated.value.isPublic,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("owner_id", userId)
    .select(ASSISTANT_COLUMNS_LEGACY)
    .single();

  if (error || !data) {
    console.warn("Unable to update assistant.", error);
    return null;
  }

  return mapAssistantRow(data as AssistantRow);
}

export async function deleteAssistant(
  userId: string,
  id: string
): Promise<boolean> {
  if (!supabase) return false;

  const { error } = await supabase
    .from("assistants")
    .delete()
    .eq("id", id)
    .eq("owner_id", userId);

  if (error) {
    console.warn("Unable to delete assistant.", error);
    return false;
  }

  return true;
}

/**
 * Public read for a share link. Migration 0040 dual-path:
 * `get_public_assistant_by_share_token` RPC first (anon can no
 * longer SELECT share_token/owner_id there, and the RPC returns
 * neither — ownerId/shareToken map to ""), legacy table read only
 * while the function does not exist.
 */
export async function fetchPublicAssistantByShareToken(
  shareToken: string
): Promise<AssistantRecord | null> {
  if (!supabase || !shareToken) return null;

  // Narrowed once here: see fetchAssistants.
  const db = supabase;

  const { signal, cancel } = timeoutSignal();
  try {
    const rpc = await db
      .rpc("get_public_assistant_by_share_token", {
        p_share_token: shareToken,
      })
      .abortSignal(signal);
    if (!rpc.error) {
      const rows = Array.isArray(rpc.data) ? rpc.data : [];
      const row = rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      return mapAssistantRow({
        ...(row as unknown as AssistantRow),
        owner_id: "",
        share_token: "",
      });
    }
    if (!isFunctionNotFoundError(rpc.error)) {
      console.warn(
        "Unable to load shared assistant.",
        rpc.error.code,
        rpc.error
      );
      return null;
    }

    const runQuery = async (columns: string) =>
      db
        .from("assistants")
        .select(columns)
        .eq("share_token", shareToken)
        .eq("is_public", true)
        .abortSignal(signal)
        .maybeSingle();

    let { data, error } = await runQuery(ASSISTANT_COLUMNS);

    // 0024: retry without the origin column, same as fetchAssistants.
    if (error && isMissingColumnError(error)) {
      ({ data, error } = await runQuery(ASSISTANT_COLUMNS_LEGACY));
    }

    if (error || !data) {
      if (error)
        console.warn("Unable to load shared assistant.", error.code, error);
      return null;
    }

    return mapAssistantRow(data as unknown as AssistantRow);
  } catch (caught) {
    console.warn("Unable to load shared assistant.", caught);
    return null;
  } finally {
    cancel();
  }
}

/**
 * Record that the user dismissed a generated assistant, so the next
 * inference run never re-proposes that name. The name is stored
 * normalised (lowercase, single spaces); the (user_id, name)
 * primary key makes the record itself the dedupe, so this upserts
 * on conflict.
 *
 * A6 item 39 (0027): the dismissal is ALSO tied to the assistant's
 * stable id, not just its current name — a rename-then-delete used
 * to defeat never-re-propose, because only the renamed name was
 * blocked while the model re-proposed the original one. The page
 * records the pre-rename name at rename time and the current name
 * at delete time, both under the same assistant id, so the two
 * rows belong to one assistant and un-dismissing by id clears
 * both. Tolerant: before migration 0027 lands, the column does
 * not exist and this retries without it (the origin retry
 * pattern) — the dismissal is name-only, as in 0024. Before
 * migration 0024 lands, the table does not exist and this returns
 * false — the deletion already happened, so the only cost is that
 * the name could be re-proposed once. Never throws.
 */
export async function dismissGeneratedAssistant(
  userId: string,
  name: string,
  assistantId?: string | null
): Promise<boolean> {
  if (!supabase) return false;
  const key = normalizeAssistantName(name);
  if (!key) return false;
  const { error } = await supabase
    .from("dismissed_generated_assistants")
    .upsert(
      assistantId
        ? { user_id: userId, name: key, assistant_id: assistantId }
        : { user_id: userId, name: key },
      { onConflict: "user_id,name" }
    );
  if (!error) return true;
  // 0027: the assistant_id column does not exist until the
  // migration is applied live — retry name-only so the dismissal
  // still lands instead of failing the delete flow.
  if (assistantId && isMissingColumnError(error)) {
    const { error: legacyError } = await supabase
      .from("dismissed_generated_assistants")
      .upsert({ user_id: userId, name: key }, { onConflict: "user_id,name" });
    if (!legacyError) return true;
    console.warn("Unable to dismiss generated assistant.", legacyError);
    return false;
  }
  console.warn("Unable to dismiss generated assistant.", error);
  return false;
}

/** One dismissed generated assistant, for the un-dismiss list. */
export interface DismissedGeneratedAssistant {
  /** Stable id of the deleted assistant (null on pre-0027 rows). */
  assistantId: string | null;
  /** Name as dismissed (normalised) — shown in the list. */
  name: string;
  dismissedAt: string | null;
}

/**
 * List the user's dismissed generated assistants for the
 * un-dismiss affordance (A6 item 40) on /assistants. Expired
 * dismissals (90 days, dismissed_at is the clock) are hidden —
 * they already stopped blocking, so there is nothing to allow
 * again. Null means "unavailable" (table not applied live yet, or
 * a failed read), never an empty list the caller could mistake
 * for "none dismissed". Never throws.
 */
export async function fetchDismissedGeneratedAssistants(
  userId: string
): Promise<DismissedGeneratedAssistant[] | null> {
  if (!supabase) return null;

  const db = supabase;

  const { signal, cancel } = timeoutSignal();
  try {
    const runQuery = async (columns: string) =>
      db
        .from("dismissed_generated_assistants")
        .select(columns)
        .eq("user_id", userId)
        .order("dismissed_at", { ascending: false })
        .abortSignal(signal);

    let { data, error } = await runQuery(
      "user_id, name, dismissed_at, assistant_id"
    );

    // 0027: until the migration is applied live the column does
    // not exist — retry without it so dismissed names still list.
    if (error && isMissingColumnError(error)) {
      ({ data, error } = await runQuery("user_id, name, dismissed_at"));
    }

    if (error || !data) {
      console.warn(
        "Unable to load dismissed assistants.",
        error?.code,
        error
      );
      return null;
    }

    const now = Date.now();
    return (
      data as unknown as {
        name: unknown;
        dismissed_at: unknown;
        assistant_id?: unknown;
      }[]
    )
      .map((row) => ({
        assistantId:
          typeof row.assistant_id === "string" ? row.assistant_id : null,
        name: typeof row.name === "string" ? row.name : "",
        dismissedAt:
          typeof row.dismissed_at === "string" ? row.dismissed_at : null,
      }))
      .filter((row) => row.name.length > 0)
      .filter((row) => !isDismissedAssistantExpired(row.dismissedAt, now));
  } catch (caught) {
    console.warn("Unable to load dismissed assistants.", caught);
    return null;
  } finally {
    cancel();
  }
}

/**
 * Undo a dismissal (A6 item 40): the name may be proposed again by
 * the next inference run. Un-dismiss by the stable id when the row
 * has one — one assistant can hold several dismissal rows (the
 * pre-rename name + the name at delete time), and clearing by id
 * removes them all at once. Pre-0027 rows have no id, so the name
 * is the fallback (the (user_id, name) key matches exactly one
 * row). False when no row matched or the delete failed — the page
 * reports that instead of claiming the suggestion is allowed
 * again. Never throws.
 */
export async function undismissGeneratedAssistant(
  userId: string,
  dismissal: { assistantId?: string | null; name: string }
): Promise<boolean> {
  if (!supabase) return false;

  if (dismissal.assistantId) {
    const { data, error } = await supabase
      .from("dismissed_generated_assistants")
      .delete()
      .eq("user_id", userId)
      .eq("assistant_id", dismissal.assistantId)
      .select("user_id");
    if (!error && Array.isArray(data) && data.length > 0) return true;
    if (error && !isMissingColumnError(error)) {
      // A real failure (not the pre-apply missing column): warn
      // and still try the name fallback below — the named row is
      // the one the user asked to allow again.
      console.warn("Unable to un-dismiss generated assistant.", error);
    }
    // No row matched by id, or the column is not applied live yet:
    // fall through to the name delete.
  }

  const key = normalizeAssistantName(dismissal.name);
  if (!key) return false;

  const { data, error } = await supabase
    .from("dismissed_generated_assistants")
    .delete()
    .eq("user_id", userId)
    .eq("name", key)
    .select("user_id")
    .maybeSingle();

  if (error) {
    console.warn("Unable to un-dismiss generated assistant.", error);
    return false;
  }

  if (!data) {
    console.warn(
      "Unable to un-dismiss generated assistant: no dismissal row matched."
    );
    return false;
  }

  return true;
}

// ----------------------------------------------------------------- memories

export async function fetchMemories(
  userId: string
): Promise<MemoryRecord[] | null> {
  if (!supabase) return null;

  const { signal, cancel } = timeoutSignal();
  try {
    const { data, error } = await supabase
      .from("memories")
      .select("id, user_id, fact, source_chat_id, confidence, created_at, updated_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(100)
      .abortSignal(signal);

    if (error || !data) {
      console.warn("Unable to load memories.", error?.code, error);
      return null;
    }

    return (data as MemoryRow[]).map(mapMemoryRow);
  } catch (caught) {
    // Network throw or the 10 s abort: null means "unavailable",
    // never an empty list the caller could mistake for "none".
    console.warn("Unable to load memories.", caught);
    return null;
  } finally {
    cancel();
  }
}

export async function updateMemory(
  userId: string,
  id: string,
  fact: string
): Promise<boolean> {
  if (!supabase) return false;

  const cleaned = fact.trim().replace(/\s+/g, " ");
  if (cleaned.length < 4 || cleaned.length > MAX_FACT_CHARS) return false;

  // .select("id").maybeSingle() proves a row was actually matched:
  // a bare .update() returns no error when zero rows match, so
  // without this the edit reports success on a memory that does not
  // exist (P2-17). Latent — the row should exist — but the honest
  // answer here is failure, not "updated".
  const { data, error } = await supabase
    .from("memories")
    .update({ fact: cleaned, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    console.warn("Unable to update memory.", error);
    return false;
  }

  if (!data) {
    console.warn("Unable to update memory: no memory row matched.");
    return false;
  }

  return true;
}

export async function deleteMemory(
  userId: string,
  id: string
): Promise<boolean> {
  if (!supabase) return false;

  // Same matched-row proof as updateMemory (P2-17): a bare .delete()
  // succeeds with zero rows matched, so "deleted" must mean a row
  // actually went away.
  const { data, error } = await supabase
    .from("memories")
    .delete()
    .eq("id", id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    console.warn("Unable to delete memory.", error);
    return false;
  }

  if (!data) {
    console.warn("Unable to delete memory: no memory row matched.");
    return false;
  }

  return true;
}

// ------------------------------------------------------ custom instructions
// Kept separate from upsertProfile in cloud.ts on purpose: the column
// only exists after the new SQL is applied, and a failed upsert would
// take the whole profile save down with it. These two functions fail
// alone and leave the profile intact.

export async function fetchCustomInstructions(
  userId: string
): Promise<string | null> {
  if (!supabase) return null;

  const { signal, cancel } = timeoutSignal();
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("custom_instructions")
      .eq("id", userId)
      .abortSignal(signal)
      .maybeSingle();

    if (error || !data) {
      if (error)
        console.warn(
          "Unable to load custom instructions.",
          error.code,
          error
        );
      return null;
    }

    const text = data.custom_instructions as string | null;
    return typeof text === "string" ? text : null;
  } catch (caught) {
    // A throw here used to reject the Settings load effect's shared
    // Promise.all and kill the memories load with it.
    console.warn("Unable to load custom instructions.", caught);
    return null;
  } finally {
    cancel();
  }
}

export async function saveCustomInstructions(
  userId: string,
  value: string
): Promise<boolean> {
  if (!supabase) return false;

  const validated = validateCustomInstructions(value);
  if (!validated.ok) return false;

  // .select("id").maybeSingle() proves the profile row was actually
  // matched: a bare .update() returns no error when zero rows match,
  // so without this the save reports success on an account whose
  // profile row does not exist (P2-17). Latent — handle_new_user()
  // should create the row — but the honest answer here is failure,
  // not "saved".
  const { data, error } = await supabase
    .from("profiles")
    .update({ custom_instructions: validated.value })
    .eq("id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    console.warn("Unable to save custom instructions.", error);
    return false;
  }

  if (!data) {
    console.warn(
      "Unable to save custom instructions: no profile row matched."
    );
    return false;
  }

  return true;
}
