/**
 * Client-side personalisation profile glue (P3).
 *
 * The profile row is the durable home of the model-inferred labels
 * (`inferred_interests`, `interests_updated_at`) and the usage counts
 * (`personalisation_counts`); this module is the browser side of that
 * sync. It never blocks chat: the inference trigger is fire-and-
 * forget, the counts sync runs on page-hide, and every function
 * never throws (a failed sync just means "kept local only").
 *
 * Inferred labels are ALSO cached in localStorage
 * (`anvix-personalisation-inferred-v1`) so the ranking call sites
 * (home chips, template picker, assistant picker) can read them
 * synchronously at mount, before any profile fetch returns. The
 * cache is a mirror — the profile row is the source of truth, and
 * the chat load refreshes the cache from it.
 */

import { getAuthHeaders } from "./api/auth-headers.ts";
import {
  MIN_MESSAGES_FOR_INFERENCE,
  shouldRunInference,
} from "./personalisation-inference.ts";
import {
  clearSignalStore,
  readSignalStore,
  signalCountsForProfile,
  type SignalStore,
} from "./personalisation-signals.ts";
import type { ProfilePersonalisationCounts } from "./supabase/cloud-mapping.ts";

/**
 * The profile write this module needs. Callers pass
 * `updateProfilePersonalisation` from `@/lib/supabase/cloud` — it is
 * injected rather than imported here because `cloud.ts` uses an
 * extensionless import the plain `node --test` runner cannot
 * resolve; the bundled app resolves it fine. Injecting also keeps
 * this module unit-testable with a stub updater.
 */
export type PersonalisationUpdater = (
  userId: string,
  patch: {
    inferredInterests?: string[] | null;
    interestsUpdatedAt?: string | null;
    personalisationCounts?: ProfilePersonalisationCounts | null;
  }
) => Promise<boolean>;

export const PERSONALISATION_INFERRED_KEY =
  "anvix-personalisation-inferred-v1";

interface InferredCache {
  labels: string[];
  updatedAt: string | null;
}

let cachedLabels: string[] | null = null;
let cachedUpdatedAt: string | null | undefined = undefined;
let triggeredThisSession = false;
let lastSyncedCountsJson: string | null = null;

function readCacheFromStorage(): InferredCache | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(PERSONALISATION_INFERRED_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    if (!Array.isArray(record.labels)) return null;
    return {
      labels: record.labels.filter(
        (entry): entry is string => typeof entry === "string"
      ),
      updatedAt:
        typeof record.updatedAt === "string" ? record.updatedAt : null,
    };
  } catch {
    return null;
  }
}

/** Model-inferred labels, memory first, localStorage second. Never throws. */
export function readCachedInferredLabels(): string[] {
  if (cachedLabels !== null) return [...cachedLabels];
  const stored = readCacheFromStorage();
  cachedLabels = stored?.labels ?? [];
  cachedUpdatedAt = stored?.updatedAt ?? null;
  return [...cachedLabels];
}

/** Last inference-related write, as cached (null = never). Never throws. */
export function readCachedInferredUpdatedAt(): string | null {
  if (cachedUpdatedAt !== undefined) return cachedUpdatedAt;
  readCachedInferredLabels();
  return cachedUpdatedAt ?? null;
}

/** Cache model labels + the run time (memory + localStorage). Never throws. */
export function cacheInferredLabels(
  labels: string[],
  updatedAt: string | null
): void {
  cachedLabels = [...labels];
  cachedUpdatedAt = updatedAt;
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      PERSONALISATION_INFERRED_KEY,
      JSON.stringify({ labels, updatedAt })
    );
  } catch {
    // Full / blocked storage: ranking just re-reads the profile.
  }
}

/** Cache only the run time (a deterministic-fallback run still gates the next trigger). Never throws. */
export function cacheInferredRunAt(updatedAt: string | null): void {
  cachedUpdatedAt = updatedAt;
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const stored = readCacheFromStorage();
    window.localStorage.setItem(
      PERSONALISATION_INFERRED_KEY,
      JSON.stringify({
        labels: stored?.labels ?? cachedLabels ?? [],
        updatedAt,
      })
    );
  } catch {
    // Ignore — the in-memory gate still holds for this session.
  }
}

/** Drop the cached inferred labels (Clear). Never throws. */
export function clearCachedInferredLabels(): void {
  cachedLabels = [];
  cachedUpdatedAt = null;
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(PERSONALISATION_INFERRED_KEY);
  } catch {
    // Ignore — the in-memory cache is already empty.
  }
}

/**
 * True when the background inference should fire: the last run is
 * missing or older than 24h AND the user has enough messages to
 * infer from. The route re-checks both gates server-side; this is
 * only the client pre-filter so the call is not made pointlessly.
 */
export function shouldTriggerInference(
  interestsUpdatedAt: string | null | undefined,
  messageCount: number,
  now: number = Date.now()
): boolean {
  return (
    messageCount >= MIN_MESSAGES_FOR_INFERENCE &&
    shouldRunInference(interestsUpdatedAt, now)
  );
}

/**
 * Fire the background inference route once per session. Fire-and-
 * forget: no awaited UI, no spinner, no error surface — a failure
 * just means "try again next session". Only model/cached labels are
 * cached as inferred; a deterministic-fallback reply only moves the
 * run-time gate (its labels are the extractor's, not the model's).
 * Returns the cached labels, or null when nothing was fetched.
 * Never throws.
 */
export async function triggerPersonalisationInference(): Promise<{
  labels: string[];
  updatedAt: string;
} | null> {
  if (triggeredThisSession) return null;
  triggeredThisSession = true;
  try {
    const headers = await getAuthHeaders();
    const response = await fetch("/api/personalisation/infer", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return null;
    }
    const body = data as Record<string, unknown>;
    const updatedAt = new Date().toISOString();
    if (body.source === "model" || body.source === "cached") {
      const labels = Array.isArray(body.labels)
        ? body.labels.filter(
            (entry): entry is string => typeof entry === "string"
          )
        : [];
      cacheInferredLabels(labels, updatedAt);
      return { labels, updatedAt };
    }
    // Deterministic fallback (or anything else): gate the next
    // trigger, but do not present extractor labels as inferred.
    cacheInferredRunAt(updatedAt);
    return null;
  } catch {
    return null;
  }
}

/**
 * Sync the local signal counts to the profile row (P3 durable
 * mirror). Change-guarded: a second call with identical counts is a
 * no-op, and empty counts are never written — so this costs at most
 * one profile write per session with new signals. Called on
 * page-hide from ChatLayout; never on a timer, never a poll.
 * Returns false when the columns are not applied live yet (kept
 * local only). Never throws.
 */
export async function syncPersonalisationCounts(
  userId: string,
  updateProfile: PersonalisationUpdater,
  overrides?: {
    store?: SignalStore;
  }
): Promise<boolean> {
  try {
    const store = overrides?.store ?? readSignalStore();
    const counts = signalCountsForProfile(store);
    if (
      Object.keys(counts.templateTaps).length === 0 &&
      Object.keys(counts.topicHits).length === 0
    ) {
      return true;
    }
    const json = JSON.stringify(counts);
    if (json === lastSyncedCountsJson) return true;
    const ok = await updateProfile(userId, {
      personalisationCounts: counts,
    });
    if (ok) lastSyncedCountsJson = json;
    return ok;
  } catch {
    return false;
  }
}

/**
 * Clear ALL personalisation data (P3): the local signal store, the
 * inferred-labels cache, AND the profile columns (tolerantly — when
 * the 0022 columns are not applied live yet, the profile part is a
 * silent no-op and the local clear still succeeds).
 *
 * NOTE: `interestsUpdatedAt` is set to NOW, not null. The once-per-
 * day gate reads the timestamp, so a null would let the very next
 * chat load re-infer the same labels from the same chats and resurrect
 * what the user just cleared. Stamping the clear as the last run
 * keeps suggestions fresh for 24h, then inference resumes.
 * Never throws.
 */
export async function clearPersonalisationData(
  userId: string,
  updateProfile: PersonalisationUpdater
): Promise<void> {
  clearSignalStore();
  clearCachedInferredLabels();
  try {
    await updateProfile(userId, {
      inferredInterests: [],
      interestsUpdatedAt: new Date().toISOString(),
      personalisationCounts: null,
    });
  } catch {
    // Tolerant: the local clear already happened; the profile
    // columns stay until the live apply (or the next sync).
  }
}

/** Tests only: reset the once-per-session trigger + sync guards. */
export function resetPersonalisationProfileSession(): void {
  triggeredThisSession = false;
  lastSyncedCountsJson = null;
  cachedLabels = null;
  cachedUpdatedAt = undefined;
}
