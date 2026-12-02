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
 * template" shows "Templates aren't set up yet".
 */

export interface UserTemplate {
  id: string;
  title: string;
  prompt: string;
  category: string;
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
  created_at: string;
}

function mapUserTemplateRow(row: UserTemplateRow): UserTemplate {
  return {
    id: row.id,
    title: row.title,
    prompt: row.prompt,
    category: row.category,
    createdAt: row.created_at,
  };
}

/** PostgREST "relation does not exist" — the 0021 table is not live yet. */
function isMissingTable(error: { code?: string } | null): boolean {
  return error?.code === "42P01";
}

/**
 * Auto-title for a saved prompt: the first 40 characters,
 * trimmed at the last word boundary inside them (a hard cut when
 * the first word alone is longer). Whitespace is collapsed first,
 * so a multi-line prompt titles cleanly.
 */
export function deriveTemplateTitle(prompt: string): string {
  const collapsed = prompt.replace(/\s+/g, " ").trim();
  if (collapsed.length <= 40) return collapsed;
  const cut = collapsed.slice(0, 40);
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace > 0) return cut.slice(0, lastSpace);
  return cut;
}

export async function fetchUserTemplates(
  userId: string
): Promise<FetchUserTemplatesResult> {
  if (!supabase) return { ok: false, error: "unavailable" };

  const { data, error } = await supabase
    .from("user_prompt_templates")
    .select("id, title, prompt, category, created_at")
    .eq("owner_id", userId)
    .order("created_at", { ascending: false });

  if (error || !data) {
    if (isMissingTable(error)) {
      return { ok: false, error: "not-set-up" };
    }
    console.warn("Unable to load your templates.", error);
    return { ok: false, error: "unavailable" };
  }

  return {
    ok: true,
    templates: (data as UserTemplateRow[]).map(mapUserTemplateRow),
  };
}

export async function saveUserTemplate(
  userId: string,
  prompt: string
): Promise<SaveUserTemplateResult> {
  if (!supabase) return { ok: false, error: "unavailable" };
  const trimmed = prompt.trim();
  if (!trimmed) return { ok: false, error: "unavailable" };

  const { data, error } = await supabase
    .from("user_prompt_templates")
    .insert({
      owner_id: userId,
      title: deriveTemplateTitle(trimmed),
      prompt: trimmed,
      category: "study",
    })
    .select("id, title, prompt, category, created_at")
    .single();

  if (error || !data) {
    if (isMissingTable(error)) {
      return { ok: false, error: "not-set-up" };
    }
    console.warn("Unable to save template.", error);
    return { ok: false, error: "unavailable" };
  }

  return { ok: true, template: mapUserTemplateRow(data as UserTemplateRow) };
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
