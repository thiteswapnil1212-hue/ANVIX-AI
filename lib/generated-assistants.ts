import {
  validateAssistantInput,
  type AssistantRecord,
} from "./assistants.ts";

/**
 * Generated assistants ("For you") — per-user assistants proposed
 * by the once-a-day personalisation inference from the user's OWN
 * chats, and stored as ordinary `assistants` rows with
 * origin "generated" (migration 0024).
 *
 * This module is PURE logic: proposal cleaning, name dedupe, and
 * the saved-assistant split the picker renders. No Supabase client,
 * no fetch, no `window` — every path pins under plain `node --test`.
 * The model call itself lives in lib/personalisation-inference.ts
 * (same once-a-day call as the labels — zero extra cost); the
 * route supplies the IO as injected deps.
 *
 * HARD RULE (sketch v5): no profession list, no profession examples
 * anywhere. Proposals come from the user's own words only — the
 * prompt carries no topic examples, and the tests use everyday
 * non-profession topics.
 */

/** How many assistant proposals one inference run may store. */
export const MAX_GENERATED_ASSISTANTS_PER_RUN = 3;
/**
 * Generated instructions stay tight: a generated assistant that
 * rambles burns quota on every chat with it. (The hard
 * validateAssistantInput cap is 8000 — proposals are cut far
 * shorter than that before validation.)
 */
export const MAX_GENERATED_ASSISTANT_INSTRUCTIONS_CHARS = 1000;
/** Description cap mirrors validateAssistantInput (500). */
export const MAX_GENERATED_ASSISTANT_DESCRIPTION_CHARS = 500;

/** One model-proposed assistant, before it becomes a row. */
export interface GeneratedAssistantProposal {
  name: string;
  description: string;
  instructions: string;
}

/**
 * The dedupe key for an assistant name: lowercase, trimmed, single
 * spaces. "DSA Coach", "dsa  coach" and " dsa coach " are the same
 * assistant — a re-proposal must never slip past on casing or
 * spacing. The same normalisation keys the dismissed store, so a
 * dismissed name stays dismissed however the model re-spells it.
 */
export function normalizeAssistantName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Dismissals NEVER expire (user rule, audit 2026-12-31): a
 * dismissed generated assistant is never re-proposed. The old
 * 90-day expiry contradicted that rule. Kept as a named
 * predicate so callers filtering dismissed rows stay correct.
 */
export function isDismissedAssistantExpired(
  _dismissedAt?: string | null,
  _now: number = Date.now()
): boolean {
  void _dismissedAt;
  void _now;
  return false;
}

/** Truncate at a sentence/word boundary, never mid-word. */
function truncateClean(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (sentence >= max * 0.5) return cut.slice(0, sentence + 1).trim();
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : cut).trim();
}

/**
 * Validate + clean one raw proposal. Returns null when it cannot be
 * an assistant: not an object, no name, or no instructions. Overlong
 * descriptions/instructions are truncated (never dropped for length
 * alone — a long instruction is still the user's topic, just cut).
 * The shared validateAssistantInput caps apply, so a generated
 * assistant can never exceed what a hand-made one may carry.
 */
export function cleanAssistantProposal(
  raw: unknown
): GeneratedAssistantProposal | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const description =
    typeof record.description === "string"
      ? truncateClean(record.description.trim(), MAX_GENERATED_ASSISTANT_DESCRIPTION_CHARS)
      : "";
  const instructions =
    typeof record.instructions === "string"
      ? truncateClean(record.instructions.trim(), MAX_GENERATED_ASSISTANT_INSTRUCTIONS_CHARS)
      : "";
  if (!name || !instructions) return null;
  const validated = validateAssistantInput({
    name,
    description,
    instructions,
  });
  if (!validated.ok || !validated.value) return null;
  return {
    name: validated.value.name,
    description: validated.value.description,
    instructions: validated.value.instructions,
  };
}

/**
 * Clean a raw assistants array: validate each entry, dedupe by
 * normalised name (first wins), cap at MAX_GENERATED_ASSISTANTS_PER_RUN.
 * Non-arrays and junk entries read as [] — never throw.
 */
export function cleanAssistantProposals(
  raw: unknown
): GeneratedAssistantProposal[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: GeneratedAssistantProposal[] = [];
  for (const entry of raw) {
    if (out.length >= MAX_GENERATED_ASSISTANTS_PER_RUN) break;
    const cleaned = cleanAssistantProposal(entry);
    if (!cleaned) continue;
    const key = normalizeAssistantName(cleaned.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/**
 * Drop proposals whose normalised name the user already has (any
 * origin — a generated name that collides with a hand-made one is
 * not a new assistant) or has dismissed. Cap at
 * MAX_GENERATED_ASSISTANTS_PER_RUN. The caller passes the names
 * exactly as stored; normalisation happens here, so a dismissed
 * "dsa coach" blocks a re-proposed "DSA Coach".
 */
export function dedupeGeneratedProposals(
  proposals: readonly GeneratedAssistantProposal[],
  existingNames: readonly string[],
  dismissedNames: readonly string[]
): GeneratedAssistantProposal[] {
  const blocked = new Set(
    [...existingNames, ...dismissedNames]
      .map((name) => normalizeAssistantName(name))
      .filter((name) => name.length > 0)
  );
  const out: GeneratedAssistantProposal[] = [];
  for (const proposal of proposals) {
    if (out.length >= MAX_GENERATED_ASSISTANTS_PER_RUN) break;
    if (blocked.has(normalizeAssistantName(proposal.name))) continue;
    out.push(proposal);
  }
  return out;
}

/** Split saved assistants into generated ("For you") and user-made. */
export interface SplitSavedAssistants {
  /** origin "generated" — the picker's "For you" section. */
  generated: AssistantRecord[];
  /** Everything else (origin "user" or absent = pre-0024 rows). */
  user: AssistantRecord[];
}

export function splitSavedAssistants(
  assistants: readonly AssistantRecord[]
): SplitSavedAssistants {
  const generated: AssistantRecord[] = [];
  const user: AssistantRecord[] = [];
  for (const assistant of assistants) {
    if (assistant.origin === "generated") generated.push(assistant);
    else user.push(assistant);
  }
  return { generated, user };
}
