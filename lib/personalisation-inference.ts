/**
 * Model inference for personalisation (P3) — the third inference
 * level in the sketch (v5 §3): summarise the user's own recent chats
 * into open-vocabulary interest labels, using the app's existing
 * cheap model, at most ONCE PER DAY per user, in the background only.
 *
 * This module is the PURE core: no Supabase client, no fetch, no
 * `window` — the route (`app/api/personalisation/infer/route.ts`)
 * supplies the IO as injected deps, so every path pins under plain
 * `node --test` (the suite's route-test pattern: test the helper,
 * verify the route by build + a live smoke check).
 *
 * HARD RULE (sketch v5): no profession list, no profession examples
 * anywhere. Labels come from the user's own words only — the prompt
 * carries no topic examples, and the tests use everyday non-profession
 * topics.
 */

import {
  cleanInterestLabel,
  extractInterestLabels,
  labelsForMessage,
  normalizeInterestLabels,
} from "./personalisation.ts";

/** Inference runs at most once per user per day. */
export const INFERENCE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** Recent user messages read per run (newest first from the DB). */
export const INFERENCE_MESSAGE_LIMIT = 20;
/** Fewer messages than this and there is nothing to infer from. */
export const MIN_MESSAGES_FOR_INFERENCE = 5;
/** Labels per run — the same cap as the deterministic extractor. */
export const INFERENCE_LABEL_LIMIT = 5;
/** One message is truncated to this before it reaches the prompt. */
const MAX_MESSAGE_CHARS = 500;

/**
 * True when an inference run is due: no previous run, an
 * unparseable timestamp, or the last run is a full day old.
 */
export function shouldRunInference(
  interestsUpdatedAt: string | null | undefined,
  now: number = Date.now()
): boolean {
  if (!interestsUpdatedAt) return true;
  const at = Date.parse(interestsUpdatedAt);
  if (Number.isNaN(at)) return true;
  return now - at >= INFERENCE_COOLDOWN_MS;
}

/**
 * Merge model-inferred labels with the local topic labels for
 * ranking: inferred first, then local, deduped (first-seen order).
 * The scorer sees one label list — the model labels simply outrank
 * the local ones by position. Q2-5: every label runs through the
 * SAME shared stopword filter (`cleanInterestLabel`) first, so a
 * model label that arrives carrying generic words — or was stored
 * before the filter grew — is cleaned here instead of bypassing
 * the filter into ranking and dynamic chips. All-filler labels
 * drop out (normalise drops the blank); a mixed label keeps only
 * its content words.
 */
export function mergeInferredLabels(
  inferred: string[],
  local: string[]
): string[] {
  return normalizeInterestLabels(
    [...inferred, ...local].map((label) => cleanInterestLabel(label))
  );
}

/**
 * The summarise prompt. It asks for labels IN THE USER'S OWN WORDS
 * from the chats themselves — no topic examples are given, so the
 * model cannot drift toward a fixed audience. The reply is a bare
 * JSON array, which `parseInferenceLabels` reads.
 */
export function buildInferencePrompt(messageTexts: string[]): string {
  const chats = messageTexts
    .map((text, index) => `${index + 1}. ${text}`)
    .join("\n");
  return (
    "Summarise what this person has been chatting about into 3 to 5 " +
    "short interest labels.\n\n" +
    "Rules:\n" +
    "- Each label is 1 to 3 words, taken from the person's own words " +
    "in the chats below — never invent a topic that is not in them.\n" +
    "- Use everyday topic words from the chats themselves: things, " +
    "activities, places, or ideas they asked about.\n" +
    "- Reply with ONLY a JSON array of strings, with 3 to 5 entries. " +
    "No other text.\n\n" +
    "Chats (most recent last):\n" +
    chats
  );
}

/**
 * Read the model's reply: the first `[...]` block, parsed as JSON,
 * string entries only, normalised and capped. Each label also runs
 * through the SAME stopword filter the deterministic extractor uses
 * (`labelsForMessage`) — a label with no content word (e.g. a bare
 * verb like "lagaye") is dropped, so it can never become a
 * "More on <verb>" chip (P1-6). Anything unparsable (prose, empty
 * array, non-string entries) reads as [] — the caller falls back
 * to the deterministic extractor, never throws.
 */
export function parseInferenceLabels(reply: string): string[] {
  const start = reply.indexOf("[");
  const end = reply.lastIndexOf("]");
  if (start === -1 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const labels = parsed.filter(
    (entry): entry is string =>
      typeof entry === "string" && entry.trim().length > 0
  );
  const contentLabels = labels.flatMap((label) => {
    const content = labelsForMessage(label);
    return content.length > 0 ? [content.join(" ")] : [];
  });
  return normalizeInterestLabels(contentLabels).slice(
    0,
    INFERENCE_LABEL_LIMIT
  );
}

/** What the route read from the profile row (null = unreadable). */
export interface StoredInferenceProfile {
  /** Stored model labels (empty when the last run stored none). */
  labels: string[];
  /** Last inference-related write, ISO timestamp (null = never). */
  updatedAt: string | null;
  /** False when no profile row exists — nothing can be stored. */
  rowExists: boolean;
}

export interface InferenceRunDeps {
  /** Stored labels + last-run timestamp; null when the profile row or the 0022 columns are unreadable. */
  readProfile: () => Promise<StoredInferenceProfile | null>;
  /** Recent user message texts, newest first. */
  readMessages: (limit: number) => Promise<string[]>;
  /** Persist labels + timestamp. False when the columns are absent (silent no-op). */
  storeLabels: (
    labels: string[],
    updatedAtIso: string
  ) => Promise<boolean>;
  /** Persist the timestamp only (24h backoff after a model failure). False when absent. */
  storeTimestampOnly: (updatedAtIso: string) => Promise<boolean>;
  /** Model call: raw reply text, or throws. Null = no model configured. */
  generateLabels: ((prompt: string) => Promise<string>) | null;
  /** Override for tests. */
  now?: number;
}

export interface InferenceRunResult {
  labels: string[];
  /** "cached" = within 24h, no model call; "model" = fresh model labels; "deterministic" = extractor fallback. */
  source: "cached" | "model" | "deterministic";
  cached: boolean;
  stored: boolean;
  /**
   * Server-stamped run time (P2-8): for a "cached" reply this is
   * the STORED run time (when the labels were actually inferred),
   * never now — the client must not stamp its own clock over it.
   * For a fresh run it is this run's time.
   */
  updatedAt: string;
  reason?: string;
}

async function tryCall<T>(
  fn: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/**
 * One inference run. Never throws, never blocks the caller: every
 * failure path returns the deterministic extractor's labels on the
 * same messages instead.
 *
 * Order: (1) fewer than 5 messages → extractor labels, nothing
 * stored; (2) a run inside the last 24h → the cached labels, no
 * model call; (3) model call → parse → store when labels parse;
 * (4) any model failure (no key, error, empty/unparsable reply) →
 * extractor labels, and only the timestamp is stored (24h backoff
 * so a broken key is not retried on every page load). Fallback
 * labels are NEVER stored as inferred labels — the transparency
 * panel shows only true model labels as inferred.
 */
export async function runPersonalisationInference(
  deps: InferenceRunDeps
): Promise<InferenceRunResult> {
  const now = deps.now ?? Date.now();
  const updatedAtIso = new Date(now).toISOString();

  const rawMessages = await tryCall(
    () => deps.readMessages(INFERENCE_MESSAGE_LIMIT),
    [] as string[]
  );
  // Newest-first in, chronological out, trimmed and capped — the
  // prompt reads oldest-to-newest and the extractor is order-free.
  const messages = rawMessages
    .map((text) => (typeof text === "string" ? text.trim() : ""))
    .filter((text) => text.length > 0)
    .map((text) => text.slice(0, MAX_MESSAGE_CHARS))
    .slice(0, INFERENCE_MESSAGE_LIMIT)
    .reverse();

  if (messages.length < MIN_MESSAGES_FOR_INFERENCE) {
    return {
      labels: extractInterestLabels(messages, INFERENCE_LABEL_LIMIT),
      source: "deterministic",
      cached: false,
      stored: false,
      updatedAt: updatedAtIso,
      reason: "not-enough-messages",
    };
  }

  const profile = await tryCall(() => deps.readProfile(), null);

  if (
    profile &&
    profile.updatedAt &&
    !shouldRunInference(profile.updatedAt, now)
  ) {
    return {
      labels: profile.labels,
      source: "cached",
      cached: true,
      stored: true,
      // P2-8: the stored run time, not now — these labels were
      // inferred up to 24h ago.
      updatedAt: profile.updatedAt,
    };
  }

  if (deps.generateLabels) {
    try {
      const raw = await deps.generateLabels(
        buildInferencePrompt(messages)
      );
      const labels = parseInferenceLabels(raw);
      if (labels.length > 0) {
        const stored = profile?.rowExists
          ? await tryCall(
              () => deps.storeLabels(labels, updatedAtIso),
              false
            )
          : false;
        return { labels, source: "model", cached: false, stored, updatedAt: updatedAtIso };
      }
      return await fallback(
        deps,
        profile,
        messages,
        updatedAtIso,
        "model-empty"
      );
    } catch {
      return await fallback(
        deps,
        profile,
        messages,
        updatedAtIso,
        "model-failed"
      );
    }
  }

  return await fallback(
    deps,
    profile,
    messages,
    updatedAtIso,
    "no-model-key"
  );
}

async function fallback(
  deps: InferenceRunDeps,
  profile: StoredInferenceProfile | null,
  messages: string[],
  updatedAtIso: string,
  reason: string
): Promise<InferenceRunResult> {
  // Backoff only: the timestamp moves so the broken/empty model is
  // not retried today, but the extractor's labels are NOT stored as
  // inferred labels — the panel must show only true model labels.
  if (profile?.rowExists) {
    await tryCall(() => deps.storeTimestampOnly(updatedAtIso), false);
  }
  return {
    labels: extractInterestLabels(messages, INFERENCE_LABEL_LIMIT),
    source: "deterministic",
    cached: false,
    stored: false,
    updatedAt: updatedAtIso,
    reason,
  };
}
