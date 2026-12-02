/**
 * Answer variants (Wave 1 feature 1) — pure helpers, no React, no IO.
 *
 * Model: when a message carries `variants`, the list holds EVERY
 * answer for that assistant slot (oldest first, INCLUDING the active
 * one) and `content` always equals `variants[activeVariantIndex]`.
 * Messages that were never regenerated have no `variants` field at
 * all and behave exactly as before.
 * History, sync, fork and export all read `content` only, so variants
 * can never leak into model history or the cloud — `toMessageInsertRow`
 * drops unknown fields by construction, and there is no variants
 * column. Variants are therefore session-only by design: on reload the
 * active answer survives as `content` and only the alternates are
 * gone. See features-wave1-implementation-plan-2026-12-01.md §1.
 */

export const MAX_REGENERATES_PER_CONVERSATION = 5;

/** True while this conversation may regenerate again (session-scoped). */
export function isRegenerateAllowed(count: number): boolean {
  return count < MAX_REGENERATES_PER_CONVERSATION;
}

/**
 * Seed the variant list for a regenerated answer: every prior answer
 * for the slot, oldest first. A never-regenerated answer seeds to
 * `[old.content]`; an already-varianted one keeps its full list. The
 * fresh answer is appended on commit (see appendVariantAnswer) —
 * never here, so a failed stream leaves the seeded list intact for
 * Retry.
 */
export function seedVariantsForRegenerate(old: {
  content: string;
  variants?: string[];
}): string[] {
  return old.variants && old.variants.length > 0
    ? [...old.variants]
    : [old.content];
}

export interface VariantMessage {
  content: string;
  variants?: string[];
  activeVariantIndex?: number;
}

/**
 * Append a finished answer to a variant-carrying message. Returns the
 * new variants list and the active index (the appended answer). For a
 * message without variants this is a no-op shape — callers only call
 * it when `variants !== undefined`.
 */
export function appendVariantAnswer(
  variants: string[] | undefined,
  text: string
): { variants: string[]; activeVariantIndex: number } {
  const next = [...(variants ?? []), text];
  return { variants: next, activeVariantIndex: next.length - 1 };
}

/**
 * Switch the displayed answer to the one at `index` (into
 * `variants`). Out-of-range indices and messages without variants
 * return the message unchanged (same reference). `content` always
 * mirrors `variants[index]` after a switch.
 */
export function switchVariant<T extends VariantMessage>(
  message: T,
  index: number
): T {
  const variants = message.variants;
  if (!variants || variants.length === 0) return message;
  if (!Number.isInteger(index) || index < 0 || index >= variants.length) {
    return message;
  }
  if (message.activeVariantIndex === index && message.content === variants[index]) {
    return message;
  }
  return {
    ...message,
    content: variants[index],
    activeVariantIndex: index,
  };
}

/** Default resend options (post-reload fallback — see plan §1 step 5). */
export function defaultResendOptions(): {
  mode: "smart";
  thinking: "fast";
  web: false;
  research: false;
  attachments: [];
  assistantId: null;
  assistant: null;
} {
  return {
    mode: "smart",
    thinking: "fast",
    web: false,
    research: false,
    attachments: [],
    assistantId: null,
    assistant: null,
  };
}
