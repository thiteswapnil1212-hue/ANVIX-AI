/**
 * RL ranking — cloud sync for the bandit ledger (P2).
 *
 * The local per-user store (`lib/personalisation-signals.ts`) is the
 * live ledger; this module is its durable mirror in
 * `ranking_arm_stats` (migration 0026, already applied live). Same
 * shape as the personalisation-counts sync
 * (`lib/personalisation-profile.ts`): page-hide keepalive upsert
 * first (a plain async Supabase `.update()` can die with the tab),
 * seed/restore on sign-in under the same A1 item 9 attribution
 * gate, and a best-effort delete on Clear. No server route, no new
 * dependency — direct PostgREST calls, RLS own-rows, per-user only.
 * Every function never throws (a failed sync just keeps the ledger
 * local-only until the next page-hide).
 */

import { getAuthHeaders } from "./api/auth-headers.ts";
import {
  readSignalStore,
  seedArmStats,
  type ArmStatsSeed,
  type SignalStore,
} from "./personalisation-signals.ts";

/** First (only) surface: the home chips. */
export const ARM_STATS_SURFACE = "home-chips";

/** One `ranking_arm_stats` row, as PostgREST holds it. */
export interface ArmStatsRow {
  user_id: string;
  surface: string;
  arm_id: string;
  successes: number;
  failures: number;
  impressions: number;
  taps: number;
  last_event_at: string;
  updated_at: string;
}

/**
 * Build the cloud rows for one local store: the union of the
 * ledger arms and the impression arms (an arm shown once but never
 * re-rendered has impressions and no ledger entry yet — its
 * impressions still belong in the evaluation denominator). The
 * decayed sums sync as stored (already decayed to their update
 * time by the event writes); consumers decay them forward at read
 * time. `taps` comes from templateTaps — the ledger itself holds
 * only successes/failures.
 */
export function armStatsRowsForSync(
  store: SignalStore,
  userId: string,
  now: number = Date.now()
): ArmStatsRow[] {
  if (!userId) return [];
  const armIds = new Set([
    ...Object.keys(store.armStats),
    ...Object.keys(store.armImpressions),
  ]);
  const rows: ArmStatsRow[] = [];
  for (const armId of armIds) {
    if (!armId || armId.startsWith("dynamic:")) continue;
    const state = store.armStats[armId];
    const impressions = store.armImpressions[armId];
    const lastEventAt =
      state?.updatedAt ?? impressions?.lastAt ?? now;
    // Validate/clamp before sync (audit: owner-writable ledger —
    // DB-side constraints are Lane E; code never writes junk).
    const clamp = (v: number | undefined, max: number) =>
      Number.isFinite(v) ? Math.min(max, Math.max(0, v as number)) : 0;
    rows.push({
      user_id: userId,
      surface: ARM_STATS_SURFACE,
      arm_id: armId.slice(0, 200),
      successes: clamp(state?.successes, 100000),
      failures: clamp(state?.failures, 100000),
      impressions: Math.floor(clamp(impressions?.count, 1000000)),
      taps: Math.floor(clamp(store.templateTaps[armId]?.count, 1000000)),
      last_event_at: new Date(lastEventAt).toISOString(),
      updated_at: new Date(now).toISOString(),
    });
  }
  return rows;
}

/**
 * Options for the arm-stats calls. Everything defaults to the live
 * configuration (env vars + this session's token); the fields exist
 * so tests can pin the call path with a stub fetch instead of a
 * real Supabase project. Same shape as
 * `PersonalisationCountsKeepaliveOptions`.
 */
export interface ArmStatsSyncOptions {
  /** Supabase project URL (default: NEXT_PUBLIC_SUPABASE_URL). */
  supabaseUrl?: string;
  /** Supabase anon key (default: NEXT_PUBLIC_SUPABASE_ANON_KEY). */
  supabaseAnonKey?: string;
  /** Signed-in user's access token (default: this session's token). */
  accessToken?: string;
  /** Injectable fetch (tests pin the call path with a stub). */
  fetchImpl?: typeof fetch;
}

interface SyncConfig {
  base: string;
  anonKey: string;
  accessToken: string;
}

/** Resolve env + token for a call, or null when anything is missing. Never throws. */
async function resolveSyncConfig(
  options: ArmStatsSyncOptions = {}
): Promise<SyncConfig | null> {
  try {
    const supabaseUrl =
      options.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey =
      options.supabaseAnonKey ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) return null;
    const headers = await getAuthHeaders();
    const headerToken = headers.Authorization;
    const accessToken =
      options.accessToken ??
      (headerToken ? headerToken.replace(/^Bearer\s+/, "") : undefined);
    if (!accessToken) return null;
    return {
      base: supabaseUrl.replace(/\/+$/, ""),
      anonKey,
      accessToken,
    };
  } catch {
    return null;
  }
}

function restHeaders(config: SyncConfig): Record<string, string> {
  return {
    apikey: config.anonKey,
    Authorization: `Bearer ${config.accessToken}`,
    "Content-Type": "application/json",
  };
}

/** Keepalive body cap, same as the conversation keepalive (60 KB): the ledger is bounded (18 static + the user's own templates), so a sync is ~4 KB — the guard is parity, not a live limit. */
const ARM_STATS_KEEPALIVE_MAX_BODY_BYTES = 60_000;

/**
 * Upsert arm-stats rows with a keepalive fetch (P2): a direct
 * PostgREST upsert on the (user_id, surface, arm_id) key, so the
 * flush can land after the tab closes. Returns false when anything
 * is missing (no env, no token, oversize body) or the write does
 * not land. Never throws.
 */
export async function sendArmStatsKeepalive(
  userId: string,
  rows: ArmStatsRow[],
  options: ArmStatsSyncOptions = {}
): Promise<boolean> {
  try {
    if (!userId || rows.length === 0) return false;
    const config = await resolveSyncConfig(options);
    if (!config) return false;
    const body = JSON.stringify(rows);
    if (body.length > ARM_STATS_KEEPALIVE_MAX_BODY_BYTES) return false;
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    const response = await doFetch(
      `${config.base}/rest/v1/ranking_arm_stats?on_conflict=user_id,surface,arm_id`,
      {
        method: "POST",
        headers: {
          ...restHeaders(config),
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body,
        keepalive: true,
      }
    );
    return response.ok;
  } catch {
    return false;
  }
}

// The sync change-guard is keyed per user id — the same A1 item 7
// shape as the counts sync: a global guard would silently skip B's
// rows when they were byte-equal to A's (same rows, different
// owner, no write).
const lastSyncedArmStatsByUser = new Map<string, string>();

/**
 * Sync the local bandit ledger to `ranking_arm_stats` (P2 durable
 * mirror). Change-guarded: a second call with identical rows is a
 * no-op, and an empty ledger is never written. Keepalive only —
 * there is no injected updater for this table (the profile updater
 * writes profile columns only), so a failed or unavailable
 * keepalive returns false and the next page-hide retries; the
 * ledger stays local-only meanwhile. Called on page-hide from the
 * counts sync; never on a timer, never a poll. Returns false when
 * the table is not applied live yet (kept local only). Never
 * throws.
 */
export async function syncArmStats(
  userId: string,
  overrides?: {
    store?: SignalStore;
    keepalive?: boolean | ArmStatsSyncOptions;
  }
): Promise<boolean> {
  try {
    if (!userId) return false;
    if (overrides?.keepalive === false) return false;
    const store = overrides?.store ?? readSignalStore();
    const rows = armStatsRowsForSync(store, userId);
    if (rows.length === 0) return true;
    // Guard on the rows WITHOUT updated_at: the sync stamps the
    // write time on every call, so comparing the full rows would
    // never match and the guard would never fire. The write time
    // is not ledger data — the guard compares the data only.
    const guardJson = JSON.stringify(
      rows.map((row) => ({ ...row, updated_at: "" }))
    );
    if (guardJson === lastSyncedArmStatsByUser.get(userId)) return true;
    const options =
      overrides?.keepalive === undefined || overrides.keepalive === true
        ? {}
        : overrides.keepalive;
    const ok = await sendArmStatsKeepalive(userId, rows, options);
    if (ok) lastSyncedArmStatsByUser.set(userId, guardJson);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Fetch this user's arm-stats rows for the home-chips surface (P2
 * restore path): a plain GET against the RLS-guarded table — the
 * caller can only ever read their own rows. Returns null when
 * anything is missing or the read fails (the table is not applied
 * live yet, the token is gone, the network is down): the local
 * ledger just starts empty. Malformed rows are skipped, never
 * trusted. Never throws.
 */
export async function fetchArmStatsRows(
  userId: string,
  options: ArmStatsSyncOptions = {}
): Promise<ArmStatsSeed[] | null> {
  try {
    if (!userId) return null;
    const config = await resolveSyncConfig(options);
    if (!config) return null;
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    const response = await doFetch(
      `${config.base}/rest/v1/ranking_arm_stats?user_id=eq.${encodeURIComponent(userId)}&surface=eq.${encodeURIComponent(ARM_STATS_SURFACE)}&select=arm_id,successes,failures,impressions,taps,updated_at`,
      {
        method: "GET",
        headers: restHeaders(config),
      }
    );
    if (!response.ok) return null;
    const data: unknown = await response.json();
    if (!Array.isArray(data)) return null;
    const rows: ArmStatsSeed[] = [];
    for (const entry of data) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        continue;
      }
      const record = entry as Record<string, unknown>;
      const updatedAt =
        typeof record.updated_at === "string"
          ? Date.parse(record.updated_at)
          : NaN;
      if (
        typeof record.arm_id !== "string" ||
        !record.arm_id ||
        record.arm_id.startsWith("dynamic:") ||
        typeof record.successes !== "number" ||
        !(record.successes >= 0) ||
        typeof record.failures !== "number" ||
        !(record.failures >= 0) ||
        typeof record.impressions !== "number" ||
        !(record.impressions >= 0) ||
        !Number.isFinite(updatedAt) ||
        updatedAt < 0
      ) {
        continue;
      }
      rows.push({
        armId: record.arm_id,
        successes: record.successes,
        failures: record.failures,
        impressions: record.impressions,
        updatedAt,
      });
    }
    return rows;
  } catch {
    return null;
  }
}

/**
 * Restore the local bandit ledger from the cloud rows on sign-in
 * (P2): fetch this user's rows, then seed an empty local ledger
 * under the same A1 item 9 attribution gate as `seedSignalCounts`.
 * Returns true when the ledger was seeded. A failed fetch, a
 * refused seed, or an empty cloud ledger all return false — the
 * user just rebuilds the ledger from their own behaviour. Never
 * throws.
 */
export async function restoreArmStats(
  userId: string,
  options: ArmStatsSyncOptions = {}
): Promise<boolean> {
  try {
    if (!userId) return false;
    const rows = await fetchArmStatsRows(userId, options);
    if (!rows || rows.length === 0) return false;
    return seedArmStats(rows, { userId });
  } catch {
    return false;
  }
}

/**
 * Delete this user's arm-stats rows (P2 Clear contract): "Clear
 * suggestions data" must wipe the cloud ledger as well as the
 * local one, or the learned order would resurrect from the cloud
 * on the next sign-in. Best-effort — a failure just means the
 * rows stay until the next Clear. Never throws.
 */
export async function deleteArmStats(
  userId: string,
  options: ArmStatsSyncOptions = {}
): Promise<boolean> {
  try {
    if (!userId) return false;
    const config = await resolveSyncConfig(options);
    if (!config) return false;
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    const response = await doFetch(
      `${config.base}/rest/v1/ranking_arm_stats?user_id=eq.${encodeURIComponent(userId)}`,
      {
        method: "DELETE",
        headers: restHeaders(config),
        keepalive: true,
      }
    );
    return response.ok;
  } catch {
    return false;
  }
}

/** Reset the sync change-guard. Called by tests AND by sign-out (via `resetPersonalisationProfileSession`) — a second user of a shared browser must not inherit the first user's "already synced" guard. */
export function resetArmStatsSyncSession(): void {
  lastSyncedArmStatsByUser.clear();
}
