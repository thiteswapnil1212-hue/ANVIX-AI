import { deriveTemplateTitle } from "@/lib/chat/template-title";
import { isMissingColumnError } from "./cloud-mapping";
import { supabase } from "./client";

/**
 * User prompt templates (Wave 2) — browser Supabase client + RLS,
 * the same shape as `assistants-memory.ts` (no API route: the only
 * /api/assistants/* route is `copy`).
 *
 * Tolerant code (P4 0019 / Wave 1 0020 pattern): until migration
 * 0021 is applied live, the table does not exist and every call
 * returns a typed `not-set-up` result instead of throwing — the
 * picker keeps showing the 18 static templates, and "Save as
 * template" shows "Templates aren't set up yet". Until migration
 * 0023 is applied live, the `source_message_id` column does not
 * exist and fetch/save retry without it (the per-message "Saved ✓"
 * marker just stays session-only until the apply).
 */

export interface UserTemplate {
  id: string;
  title: string;
  prompt: string;
  category: string;
  /** Q2-6 (0023): the chat message this template was saved from, if any. */
  sourceMessageId?: string | null;
  createdAt: string;
}

export type UserTemplatesError = "not-set-up" | "unavailable";

export type FetchUserTemplatesResult =
  | { ok: true; templates: UserTemplate[] }
  | { ok: false; error: UserTemplatesError };

export type SaveUserTemplateResult =
  | { ok: true; template: UserTemplate }
  | { ok: false; error: UserTemplatesError };

interface UserTemplateRow {
  id: string;
  title: string;
  prompt: string;
  category: string;
  source_message_id?: string | null;
  created_at: string;
}

const TEMPLATE_COLUMNS =
  "id, title, prompt, category, source_message_id, created_at";
const TEMPLATE_COLUMNS_LEGACY = "id, title, prompt, category, created_at";

function mapUserTemplateRow(row: UserTemplateRow): UserTemplate {
  return {
    id: row.id,
    title: row.title,
    prompt: row.prompt,
    category: row.category,
    sourceMessageId: row.source_message_id ?? null,
    createdAt: row.created_at,
  };
}

/** PostgREST "relation does not exist" — the 0021 table is not live yet. */
function isMissingTable(error: { code?: string } | null): boolean {
  return error?.code === "42P01";
}

export async function fetchUserTemplates(
  userId: string
): Promise<FetchUserTemplatesResult> {
  if (!supabase) return { ok: false, error: "unavailable" };

  // Narrowed once here: `supabase` is a module binding, so a closure
  // cannot rely on the null check above — capture the narrowed value.
  const db = supabase;

  const runQuery = async (columns: string) =>
    db
      .from("user_prompt_templates")
      .select(columns)
      .eq("owner_id", userId)
      .order("created_at", { ascending: false });

  let { data, error } = await runQuery(TEMPLATE_COLUMNS);

  // Q2-6 (0023): until the migration is applied live the column
  // does not exist — retry without it so the picker still loads.
  if (error && isMissingColumnError(error)) {
    ({ data, error } = await runQuery(TEMPLATE_COLUMNS_LEGACY));
  }

  if (error || !data) {
    if (isMissingTable(error)) {
      return { ok: false, error: "not-set-up" };
    }
    console.warn("Unable to load your templates.", error);
    return { ok: false, error: "unavailable" };
  }

  return {
    ok: true,
    templates: (data as unknown as UserTemplateRow[]).map(mapUserTemplateRow),
  };
}

export async function saveUserTemplate(
  userId: string,
  prompt: string,
  sourceMessageId?: string
): Promise<SaveUserTemplateResult> {
  if (!supabase) return { ok: false, error: "unavailable" };
  const trimmed = prompt.trim();
  if (!trimmed) return { ok: false, error: "unavailable" };

  const db = supabase;

  const runInsert = async (withSource: boolean) =>
    db
      .from("user_prompt_templates")
      .insert({
        owner_id: userId,
        title: deriveTemplateTitle(trimmed),
        prompt: trimmed,
        category: "study",
        ...(withSource && sourceMessageId
          ? { source_message_id: sourceMessageId }
          : {}),
      })
      .select(withSource ? TEMPLATE_COLUMNS : TEMPLATE_COLUMNS_LEGACY)
      .single();

  let { data, error } = await runInsert(true);

  // Q2-6 (0023): until the migration is applied live the column
  // does not exist — retry without it so the save still lands (the
  // marker just stays session-only until the apply).
  if (error && isMissingColumnError(error)) {
    ({ data, error } = await runInsert(false));
  }

  if (error || !data) {
    if (isMissingTable(error)) {
      return { ok: false, error: "not-set-up" };
    }
    console.warn("Unable to save template.", error);
    return { ok: false, error: "unavailable" };
  }

  return {
    ok: true,
    template: mapUserTemplateRow(data as unknown as UserTemplateRow),
  };
}

export async function deleteUserTemplate(
  userId: string,
  id: string
): Promise<boolean> {
  if (!supabase) return false;

  const { error } = await supabase
    .from("user_prompt_templates")
    .delete()
    .eq("owner_id", userId)
    .eq("id", id);

  if (error) {
    console.warn("Unable to delete template.", error);
    return false;
  }
  return true;
}
