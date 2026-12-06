/**
 * Per-user assistant relevance (Part B).
 *
 * RELEVANCE RULE: a starter assistant is relevant to a user iff
 * there EXISTS a user label/topic L such that
 * `matchScore(L, "<name> <description>") >= 0.5` — the existing
 * DYNAMIC_DEDUPE_THRESHOLD, the same 0.5 the dynamic chips already
 * use to decide "same topic". `matchScore` is the share of the
 * label's tokens appearing in the text, 0–1, so a single-word
 * label that appears scores 1.0, a two-word label with one word
 * present scores 0.5 (relevant), and a three-word label with one
 * word present scores 1/3 (not relevant).
 *
 * Labels come ONLY from the user's own inferred labels + local
 * topic labels — the same inputs ranking already uses. No new
 * model call, no new storage, no hardcoded list: nothing here
 * names a profession, audience, or topic of its own.
 */

import { matchScore } from "./personalisation.ts";
import { DYNAMIC_DEDUPE_THRESHOLD } from "./personalisation-dynamic.ts";

/** The relevance bar: the existing dynamic-dedupe threshold (0.5). */
export const ASSISTANT_RELEVANCE_THRESHOLD = DYNAMIC_DEDUPE_THRESHOLD;

/** The fields relevance reads: a starter's name + description. */
export interface RelevantAssistantLike {
  name: string;
  description: string;
}

/**
 * True when at least one of the user's labels matches the
 * assistant's name + description at or above the threshold.
 * Empty labels → false (the picker treats "no labels" as a cold
 * start and shows the full general set instead).
 */
export function isAssistantRelevant(
  assistant: RelevantAssistantLike,
  labels: readonly string[]
): boolean {
  const text = `${assistant.name} ${assistant.description}`;
  return labels.some(
    (label) => matchScore(label, text) >= ASSISTANT_RELEVANCE_THRESHOLD
  );
}

export interface StarterSplit<T> {
  /**
   * Starters to show: the relevant ones, plus the selected starter
   * when it would otherwise be filtered out (the current selection
   * is never hidden). Cold start (no labels) = the full list.
   */
  visible: T[];
  /** How many starters the filter hides. */
  hiddenCount: number;
  /** True when labels exist and at least one starter is hidden. */
  filtered: boolean;
}

/**
 * Split the starter catalogue by relevance for one user. Saved
 * assistants are NOT passed here — they are always shown in full.
 *
 * A4 item 12: when labels exist but NO starter matches (and none
 * is selected), the list falls back to the full catalogue — the
 * cold-start behaviour. Showing an empty "Starters" heading with
 * nothing under it is a dead end; the user still needs to see
 * what exists, and "Show all" cannot rescue a list that is empty
 * before it is even offered.
 */
export function splitStartersByRelevance<T extends RelevantAssistantLike>(
  starters: readonly T[],
  labels: readonly string[],
  selectedName: string | null
): StarterSplit<T> {
  if (labels.length === 0) {
    return { visible: [...starters], hiddenCount: 0, filtered: false };
  }
  const visible = starters.filter(
    (starter) =>
      isAssistantRelevant(starter, labels) || starter.name === selectedName
  );
  if (visible.length === 0) {
    return { visible: [...starters], hiddenCount: 0, filtered: false };
  }
  const hiddenCount = starters.length - visible.length;
  return { visible, hiddenCount, filtered: hiddenCount > 0 };
}
