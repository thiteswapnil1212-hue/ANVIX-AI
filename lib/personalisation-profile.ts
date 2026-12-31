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
 * (`anvix-personalisation-inferred-v1:<userId>` — one key per user,
 * see `setPersonalisationUserId`) so the ranking call sites (home
 * chips, template picker, assistant picker) can read them
 * synchronously at mount, before any profile fetch returns. The
 * cache is a mirror — the profile row is the source of truth, and
 * the chat load refreshes the cache from it. Unbound reads return
 * [] and unbound writes no-op (fail closed), so a guest render —
 * or a render before the bind lands — can never read or write
 * another user's labels. Legacy payloads under the bare base key
 * are never read.
 */

import { getAuthHeaders } from "./api/auth-headers.ts";
import {
  MIN_MESSAGES_FOR_INFERENCE,
  shouldRunInference,
} from "./personalisation-inference.ts";
import {
  clearSignalStore,
  readSignalStore,
  recordSeedAttribution,
  signalCountsForProfile,
  type SignalStore,
} from "./personalisation-signals.ts";
import {
  deleteArmStats,
  resetArmStatsSyncSession,
  syncArmStats,
} from "./ranking-bandit-sync.ts";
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

/**
 * The user this cache is bound to. ChatLayout binds the signed-in
 * user on every render; AuthProvider unbinds on sign-out. The
 * in-memory mirror (`cachedLabels` / `cachedUpdatedAt`) belongs to
 * the bound user: changing the binding resets it, so an SPA
 * account switch without a reload cannot leak the previous user's
 * labels through memory. UNBOUND (null) = fail closed: reads
 * return [], writes no-op.
 */
let boundUserId: string | null = null;

/**
 * Bind the inferred-labels cache to one user (null = unbind, fail
 * closed). Idempotent for the same user; resets the in-memory
 * mirror whenever the bound user changes.
 *
 * A1 item 6: the once-per-session inference flag belongs to the
 * bound user — a bind change re-arms it, so a second user in the
 * same tab gets their own inference run instead of inheriting the
 * first user's "already triggered" flag (which left them with no
 * labels and no "For you").
 */
export function setPersonalisationUserId(userId: string | null): void {
  if (userId === boundUserId) return;
  boundUserId = userId;
  cachedLabels = null;
  cachedUpdatedAt = undefined;
  triggeredThisSession = false;
}

/** The storage key for the bound user, or null when unbound. */
function storageKey(): string | null {
  return boundUserId === null
    ? null
    : `${PERSONALISATION_INFERRED_KEY}:${boundUserId}`;
}

/** Best-effort: drop a legacy payload under the bare base key. */
function removeLegacyKey(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(PERSONALISATION_INFERRED_KEY);
  } catch {
    // Ignore — the legacy key is never read either way.
  }
}

/**
 * Best-effort: remove every per-user inferred-labels key. A1
 * item 8: sign-out from a page that never bound the cache (Navbar
 * / Settings on a fresh load) has no bound key to remove, but
 * per-user keys from an earlier bind may still be stored — the
 * clear must sweep them instead of no-op'ing. Enumerates via
 * length/key (the storage API); when enumeration is unavailable
 * the sweep silently does nothing.
 */
function removeAllPerUserKeys(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const storage = window.localStorage;
    const prefix = `${PERSONALISATION_INFERRED_KEY}:`;
    if (
      typeof storage.length !== "number" ||
      typeof storage.key !== "function"
    ) {
      return;
    }
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Ignore — the in-memory cache is already empty.
  }
}

interface InferredCache {
  labels: string[];
  updatedAt: string | null;
}

let cachedLabels: string[] | null = null;
let cachedUpdatedAt: string | null | undefined = undefined;
let triggeredThisSession = false;
// A1 item 7: the sync change-guard is keyed per user id — the old
// module-global guard silently skipped B's counts when they were
// byte-equal to A's (same counts, different owner, no write).
const lastSyncedCountsByUser = new Map<string, string>();

function readCacheFromStorage(): InferredCache | null {
  try {
    const key = storageKey();
    if (key === null || typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(key);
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

/** Model-inferred labels, memory first, localStorage second. Never throws. Unbound → []. */
export function readCachedInferredLabels(): string[] {
  if (boundUserId === null) return [];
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

/** Cache model labels + the run time (memory + localStorage). Never throws. Unbound → no-op. */
export function cacheInferredLabels(
  labels: string[],
  updatedAt: string | null
): void {
  if (boundUserId === null) return;
  const key = storageKey();
  cachedLabels = [...labels];
  cachedUpdatedAt = updatedAt;
  try {
    if (key === null || typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      key,
      JSON.stringify({ labels, updatedAt })
    );
    removeLegacyKey();
  } catch {
    // Full / blocked storage: ranking just re-reads the profile.
  }
}

/** Cache only the run time (a deterministic-fallback run still gates the next trigger). Never throws. Unbound → no-op. */
export function cacheInferredRunAt(updatedAt: string | null): void {
  if (boundUserId === null) return;
  const key = storageKey();
  cachedUpdatedAt = updatedAt;
  try {
    if (key === null || typeof window === "undefined" || !window.localStorage) return;
    const stored = readCacheFromStorage();
    window.localStorage.setItem(
      key,
      JSON.stringify({
        labels: stored?.labels ?? cachedLabels ?? [],
        updatedAt,
      })
    );
    removeLegacyKey();
  } catch {
    // Ignore — the in-memory gate still holds for this session.
  }
}

/** Drop the cached inferred labels (Clear). Never throws. Unbound → sweep every per-user key (A1 item 8), so a sign-out that never bound the cache still removes stored labels. */
export function clearCachedInferredLabels(): void {
  cachedLabels = [];
  cachedUpdatedAt = null;
  // A1 item 44: the legacy bare key is never read, but Clear must
  // not leave it behind either — drop it on every clear, bound or
  // not (removeLegacyKey is a no-op without storage).
  removeLegacyKey();
  try {
    const key = storageKey();
    if (key === null) {
      removeAllPerUserKeys();
      return;
    }
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(key);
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
  /** Server-stamped run time (null = the server did not say). */
  updatedAt: string | null;
} | null> {
  if (triggeredThisSession) return null;
  triggeredThisSession = true;
  // Cross-account race guard (audit P1): capture who this run is
  // for; if the bound user changed while in flight, drop the
  // result instead of caching A's labels under B.
  const runForUserId = boundUserId;
  try {
    const headers = await getAuthHeaders();
    const response = await fetch("/api/personalisation/infer", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
    });
    if (boundUserId !== runForUserId) return null;
    if (!response.ok) return null;
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return null;
    }
    const body = data as Record<string, unknown>;
    // P2-8: the run time is the SERVER's stamp, never this client's
    // clock. A "cached" reply replays labels inferred up to 24h
    // ago — stamping now would pretend a fresh run just happened
    // and push the next inference a full day past the true run.
    // The route returns its updatedAt; when it is absent (an
    // older deployment), the cached time is unknown (null), not now.
    const serverUpdatedAt =
      typeof body.updatedAt === "string" ? body.updatedAt : null;
    if (body.source === "model" || body.source === "cached") {
      const labels = Array.isArray(body.labels)
        ? body.labels.filter(
            (entry): entry is string => typeof entry === "string"
          )
        : [];
      cacheInferredLabels(labels, serverUpdatedAt);
      return { labels, updatedAt: serverUpdatedAt };
    }
    // Deterministic fallback (or anything else): gate the next
    // trigger, but do not present extractor labels as inferred.
    cacheInferredRunAt(serverUpdatedAt);
    return null;
  } catch {
    return null;
  }
}

/**
 * Options for the keepalive counts flush (P2-5). Everything
 * defaults to the live configuration (env vars + this session's
 * token); the fields exist so tests can pin the call path with a
 * stub fetch instead of a real Supabase project.
 */
export interface PersonalisationCountsKeepaliveOptions {
  /** Supabase project URL (default: NEXT_PUBLIC_SUPABASE_URL). */
  supabaseUrl?: string;
  /** Supabase anon key (default: NEXT_PUBLIC_SUPABASE_ANON_KEY). */
  supabaseAnonKey?: string;
  /** Signed-in user's access token (default: this session's token). */
  accessToken?: string;
  /** Injectable fetch (tests pin the call path with a stub). */
  fetchImpl?: typeof fetch;
}

/**
 * Write the signal counts with a keepalive fetch (P2-5): a direct
 * REST PATCH to the caller's own profiles row, same columns the
 * injected updater writes. The Supabase JS client's `.update()` is
 * a plain async fetch with no keepalive, so a tab closed
 * mid-request can drop the write; a keepalive fetch is allowed to
 * outlive the page, so the page-hide flush actually lands.
 * Returns false when anything is missing (no env, no token) or
 * the write does not land — callers fall back to the injected
 * updater. Never throws.
 */
export async function sendPersonalisationCountsKeepalive(
  userId: string,
  counts: ProfilePersonalisationCounts,
  options: PersonalisationCountsKeepaliveOptions = {}
): Promise<boolean> {
  try {
    const supabaseUrl =
      options.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey =
      options.supabaseAnonKey ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) return false;
    const headers = await getAuthHeaders();
    const headerToken = headers.Authorization;
    const accessToken =
      options.accessToken ??
      (headerToken ? headerToken.replace(/^Bearer\s+/, "") : undefined);
    if (!accessToken) return false;
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    const response = await doFetch(
      `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
      {
        method: "PATCH",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          personalisation_counts: counts,
          updated_at: new Date().toISOString(),
        }),
        keepalive: true,
      }
    );
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Sync the local signal counts to the profile row (P3 durable
 * mirror). Change-guarded: a second call with identical counts is a
 * no-op, and empty counts are never written — so this costs at most
 * one profile write per session with new signals. Called on
 * page-hide from ChatLayout; never on a timer, never a poll.
 * With `overrides.keepalive` (ChatLayout passes `true`), the write
 * goes out as a keepalive REST PATCH first (P2-5), so it can land
 * after the tab closes; a failed or unavailable keepalive falls
 * back to the injected updater (the old best-effort path).
 * RL P2: the bandit ledger syncs alongside (same call, same
 * cadence) via `syncArmStats` — best-effort, and never affects
 * this function's return value.
 * Returns false when the columns are not applied live yet (kept
 * local only). Never throws.
 */
export async function syncPersonalisationCounts(
  userId: string,
  updateProfile: PersonalisationUpdater,
  overrides?: {
    store?: SignalStore;
    keepalive?: boolean | PersonalisationCountsKeepaliveOptions;
  }
): Promise<boolean> {
  try {
    const store = overrides?.store ?? readSignalStore();
    // RL P2: the bandit ledger syncs alongside the counts, on the
    // same page-hide cadence — best-effort, never affects the counts
    // result, and runs before the empty-counts early return below
    // (an impressions-only ledger must still sync when there are no
    // taps/topics yet). A failed arm sync just retries next hide.
    await syncArmStats(userId, {
      store,
      keepalive: overrides?.keepalive,
    });
    const counts = signalCountsForProfile(store);
    if (
      Object.keys(counts.templateTaps).length === 0 &&
      Object.keys(counts.topicHits).length === 0
    ) {
      return true;
    }
    const json = JSON.stringify(counts);
    if (json === lastSyncedCountsByUser.get(userId)) return true;
    if (overrides?.keepalive !== undefined && overrides.keepalive !== false) {
      const flushed = await sendPersonalisationCountsKeepalive(
        userId,
        counts,
        overrides.keepalive === true ? {} : overrides.keepalive
      );
      if (flushed) {
        lastSyncedCountsByUser.set(userId, json);
        // A1 item 9: this device legitimately handled these counts
        // for this user — remember it, so a later seed from the
        // row can be attributed to this user on this device.
        recordSeedAttribution(userId, json);
        return true;
      }
      // Fall through to the injected updater.
    }
    const ok = await updateProfile(userId, {
      personalisationCounts: counts,
    });
    if (ok) {
      lastSyncedCountsByUser.set(userId, json);
      // A1 item 9: see the keepalive branch above.
      recordSeedAttribution(userId, json);
    }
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
  // RL P2: Clear wipes the cloud ledger too, or the learned order
  // would resurrect from ranking_arm_stats on the next sign-in.
  // Best-effort and tolerant like the profile part above.
  try {
    await deleteArmStats(userId);
  } catch {
    // Tolerant: the local clear already happened.
  }
}

/** Reset the once-per-session trigger + sync guards, and unbind the cache. Called by tests AND by AuthProvider.signOut (A1 item 6) — sign-out must re-arm the inference trigger for the next user of a shared browser, even on a page where ChatLayout never mounted (so no bind change fires). */
export function resetPersonalisationProfileSession(): void {
  triggeredThisSession = false;
  lastSyncedCountsByUser.clear();
  // RL P2: a second user of a shared browser must not inherit the
  // first user's arm-stats "already synced" guard either.
  resetArmStatsSyncSession();
  cachedLabels = null;
  cachedUpdatedAt = undefined;
  boundUserId = null;
}
