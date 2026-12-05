import { supabase } from "./client";
import { isMissingColumnError } from "./cloud-mapping";
import {
  filterAssistantTools,
  parseAssistantMode,
  validateAssistantInput,
  validateCustomInstructions,
  type AssistantRecord,
  type AssistantInput,
} from "@/lib/assistants";
import { normalizeAssistantName } from "@/lib/generated-assistants";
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

/** Public read for a share link — RLS allows select on public rows. */
export async function fetchPublicAssistantByShareToken(
  shareToken: string
): Promise<AssistantRecord | null> {
  if (!supabase || !shareToken) return null;

  // Narrowed once here: see fetchAssistants.
  const db = supabase;

  const { signal, cancel } = timeoutSignal();
  try {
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
 * on conflict. Tolerant: before migration 0024 lands, the table
 * does not exist and this returns false — the deletion already
 * happened, so the only cost is that the name could be re-proposed
 * once. Never throws.
 */
export async function dismissGeneratedAssistant(
  userId: string,
  name: string
): Promise<boolean> {
  if (!supabase) return false;
  const key = normalizeAssistantName(name);
  if (!key) return false;
  const { error } = await supabase
    .from("dismissed_generated_assistants")
    .upsert({ user_id: userId, name: key }, { onConflict: "user_id,name" });
  if (error) {
    console.warn("Unable to dismiss generated assistant.", error);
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
