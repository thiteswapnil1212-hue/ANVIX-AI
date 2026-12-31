/**
 * Quota meter — "used X of today's free allowance", per caller.
 *
 * Data sources, in order:
 *   1. `usage_events` (Supabase) — hourly aggregates, one row per
 *      caller + scope + hour. The only durable source.
 *   2. In-memory staging buckets in this module — requests counted
 *      since the last flush to `usage_events`. A bulk flush attempt
 *      runs at most once a minute and never blocks a response; a
 *      failed flush (table/RPC not created yet) backs off for 10
 *      minutes and the counts stay in memory. The one exception is
 *      the write-through flush (`flushUsageBucketNow`): a
 *      just-completed chat send flushes its own bucket immediately,
 *      bypassing the 1-minute throttle, because a usage read after
 *      the send may be served by a different server instance whose
 *      staging is empty — only the durable row is current there.
 *   3. The Wave 1 rate limiter's own windows (`countRecentRequests`
 *      in lib/rate-limit.ts) — the fallback when the DB is unavailable
 *      entirely. The /api/usage route picks this path; this module
 *      never touches the limiter directly.
 *
 * Individual requests are never stored: no prompts, no raw rows, one
 * counter per hour. "Today" is the UTC calendar day, and the allowance
 * is ANVIX's own daily usage guide for the shared key — an app policy
 * number, NOT a Google published quota (Google does not publish a
 * single RPD for these models) and NOT an enforced cap: no
 * chat/build/agent/generate route rejects a request for passing it
 * (P1-1 — backend enforcement is pending the caps-backend decision).
 * The only binding limit on chat is the 30 requests / 60 seconds
 * rate limit in app/api/chat/route.ts. Callers on their own key
 * (BYOK) are not bound by the shared guide; the meter still shows
 * their counts.
 *
 * Semantic (A-P2-4, 2026-12-07): the meter counts ATTEMPTS, not
 * successes, in every scope. All six metered routes record before
 * the model call — after validation + key resolution, so a rejected
 * (400/401/500-config) request is not counted, but a request that
 * reaches the provider is counted even when the provider then fails
 * or times out, because the attempt still burned provider quota.
 * The day caps are enforced against (G-01) must reuse this
 * semantic; do not re-split attempts vs successes per scope.
 */

// "mcp" (MCP Phase 1): connected-tool calls in Deep mode. Same
// display-guide-only semantics as every other scope — the binding
// limit is the 30 tool calls/min rate limit in the chat route.
export const USAGE_SCOPES = ["chat", "build", "agent", "generate", "mcp"] as const;
export type UsageScope = (typeof USAGE_SCOPES)[number];

export function isUsageScope(value: unknown): value is UsageScope {
  return (
    typeof value === "string" &&
    (USAGE_SCOPES as readonly string[]).includes(value)
  );
}

/** Daily usage guide per scope, for shared-key callers (app policy).
 *  A display guide only — not an enforced cap (P1-1). */
export const DAILY_FREE_ALLOWANCE: Record<UsageScope, number> = {
  chat: 100,
  build: 10,
  agent: 20,
  generate: 20,
  mcp: 50,
};

export interface QuotaMeter {
  scope: UsageScope;
  used: number;
  limit: number;
  remaining: number;
  percentUsed: number;
  overLimit: boolean;
}

export function buildQuotaMeter(scope: UsageScope, used: number): QuotaMeter {
  const limit = DAILY_FREE_ALLOWANCE[scope];
  const safeUsed = Math.max(0, Math.floor(used));
  return {
    scope,
    used: safeUsed,
    limit,
    remaining: Math.max(0, limit - safeUsed),
    percentUsed: Math.min(100, Math.round((safeUsed / limit) * 100)),
    overLimit: safeUsed >= limit,
  };
}

/** Enforcement helper for routes (audit U1): true when today's
 * used count has reached the daily allowance for the scope.
 * Routes (Lane A/B) call this before the provider call for
 * shared-key callers; BYOK callers are exempt by route policy. */
export function isOverDailyAllowance(scope: UsageScope, usedToday: number): boolean {
  return Math.max(0, Math.floor(usedToday)) >= DAILY_FREE_ALLOWANCE[scope];
}

export function buildQuotaMeters(
  usedByScope: Record<UsageScope, number>
): QuotaMeter[] {
  return USAGE_SCOPES.map((scope) => buildQuotaMeter(scope, usedByScope[scope] ?? 0));
}

// ------------------------------------------------------------ time buckets

/** Truncate a date to the start of its UTC hour, as an ISO string. */
export function hourStartIso(date: Date = new Date()): string {
  const d = new Date(date);
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
}

/** The UTC calendar day (`YYYY-MM-DD`) a date falls on. */
export function utcDayIso(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The caller identity stored in `usage_events`: the part of a
 * rate-limit key after the scope — `user:<uuid>` or `ip:<address>`.
 */
export function callerIdentity(rateLimitKey: string): string {
  const rest = rateLimitKey.split(":").slice(1).join(":");
  const identity = rest || rateLimitKey;
  // Raw IPs must not be stored in usage_events (audit): hash the
  // IP part. User ids are already pseudonymous UUIDs.
  if (identity.startsWith("ip:")) {
    let hash = 0x811c9dc5;
    const ip = identity.slice(3);
    for (let i = 0; i < ip.length; i++) {
      hash ^= ip.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return `ip:h${(hash >>> 0).toString(16)}`;
  }
  return identity;
}

// ------------------------------------------------------- in-memory staging

interface StagingBucket {
  callerKey: string;
  scope: UsageScope;
  hourStart: string;
  count: number;
  flushed: number;
  /** Count claimed by an in-flight flush (double-count guard). */
  claimed: number;
}
const MAX_STAGING_BUCKETS = 5000;

const staging = new Map<string, StagingBucket>();

function bucketKey(
  callerKey: string,
  scope: UsageScope,
  hourStart: string
): string {
  return `${callerKey}|${scope}|${hourStart}`;
}

/** Count one request in the staging bucket for its UTC hour. */
export function recordUsage(
  scope: UsageScope,
  callerKey: string,
  now: Date = new Date()
): void {
  const hourStart = hourStartIso(now);
  const key = bucketKey(callerKey, scope, hourStart);
  const bucket = staging.get(key);
  if (bucket) {
    bucket.count += 1;
  } else {
    // Bound the staging Map (audit): evict fully-flushed/oldest.
    if (staging.size >= MAX_STAGING_BUCKETS) {
      for (const [k, b] of staging) {
        if (b.count - b.flushed - b.claimed <= 0) staging.delete(k);
        if (staging.size < MAX_STAGING_BUCKETS) break;
      }
      while (staging.size >= MAX_STAGING_BUCKETS) {
        const oldest = staging.keys().next().value;
        if (oldest === undefined) break;
        staging.delete(oldest);
      }
    }
    staging.set(key, {
      callerKey,
      scope,
      hourStart,
      count: 1,
      flushed: 0,
      claimed: 0,
    });
  }
}

/** Test seam: read the staging buckets. Routes never call this. */
export function getStagingSnapshot(): StagingBucket[] {
  return [...staging.values()];
}

/** Test seam: clear all staging state. */
export function resetUsageStaging(): void {
  staging.clear();
  lastFlushAttemptMs = 0;
  unavailableUntilMs = 0;
}

/**
 * Counts not yet flushed to the DB, for one caller on one UTC day.
 * These are added on top of the `usage_events` rows so the meter is
 * never behind the requests already served.
 */
export function unflushedTodayCounts(
  callerKey: string,
  dayIso: string
): Record<UsageScope, number> {
  const counts: Record<UsageScope, number> = {
    chat: 0,
    build: 0,
    agent: 0,
    generate: 0,
    mcp: 0,
  };
  for (const bucket of staging.values()) {
    if (bucket.callerKey !== callerKey) continue;
    if (!bucket.hourStart.startsWith(dayIso)) continue;
    counts[bucket.scope] += bucket.count - bucket.flushed;
  }
  return counts;
}

// ------------------------------------------------------------ aggregation

export interface UsageEventRow {
  scope: string;
  hour_start: string;
  request_count: number;
}

/**
 * Merge durable hourly rows + unflushed staging counts into today's
 * per-scope totals for one caller. Rows for other callers, other days,
 * or unknown scopes are ignored. Pure — unit-tested without a DB.
 */
export function aggregateTodayUsage(
  rows: UsageEventRow[],
  callerKey: string,
  dayIso: string
): Record<UsageScope, number> {
  const totals: Record<UsageScope, number> = {
    chat: 0,
    build: 0,
    agent: 0,
    generate: 0,
    mcp: 0,
  };

  for (const row of rows) {
    if (!isUsageScope(row.scope)) continue;
    if (!row.hour_start.startsWith(dayIso)) continue;
    totals[row.scope] += Math.max(0, Math.floor(row.request_count) || 0);
  }

  const unflushed = unflushedTodayCounts(callerKey, dayIso);
  for (const scope of USAGE_SCOPES) {
    totals[scope] += unflushed[scope];
  }

  return totals;
}

// ------------------------------------------------------------------ flush

export interface UsageFlushRow {
  callerKey: string;
  scope: UsageScope;
  hourStart: string;
  /** Requests in this bucket not yet flushed. */
  count: number;
}

/**
 * Write one bucket increment to durable storage. Routes pass a closure
 * that calls `supabase.rpc("increment_usage", ...)` and returns true on
 * success; the meter never imports Supabase itself, so this stays
 * unit-testable and the DB stays a best-effort sink.
 */
export type FlushOneBucket = (row: UsageFlushRow) => Promise<boolean>;

const FLUSH_MIN_INTERVAL_MS = 60_000;
const FLUSH_BACKOFF_MS = 10 * 60_000;

let lastFlushAttemptMs = 0;
let unavailableUntilMs = 0;

export interface FlushResult {
  flushedBuckets: number;
  /** True when the flush was skipped (throttled or backed off). */
  skipped: boolean;
}

/**
 * Flush dirty staging buckets. At most once a minute; a failed bucket
 * backs off for 10 minutes (e.g. the SQL file was never run). Never
 * throws — a flush that cannot run leaves the counts in memory.
 * For the write-through path of a just-completed send, which bypasses
 * the 1-minute throttle for its own bucket, see flushUsageBucketNow.
 */
export async function flushUsageBuckets(
  flushOne: FlushOneBucket,
  nowMs: number = Date.now()
): Promise<FlushResult> {
  if (nowMs < unavailableUntilMs) return { flushedBuckets: 0, skipped: true };
  if (nowMs - lastFlushAttemptMs < FLUSH_MIN_INTERVAL_MS) {
    return { flushedBuckets: 0, skipped: true };
  }
  lastFlushAttemptMs = nowMs;

  let flushedBuckets = 0;
  for (const [key, bucket] of [...staging.entries()]) {
    const pending = bucket.count - bucket.flushed - bucket.claimed;
    if (pending <= 0) {
      if (bucket.count - bucket.flushed <= 0 && bucket.claimed === 0) staging.delete(key);
      continue;
    }
    bucket.claimed += pending;

    let ok = false;
    try {
      ok = await flushOne({
        callerKey: bucket.callerKey,
        scope: bucket.scope,
        hourStart: bucket.hourStart,
        count: pending,
      });
    } catch {
      ok = false;
    }

    bucket.claimed -= pending;
    if (!ok) {
      // Table/RPC missing (or DB down): stop trying for a while.
      unavailableUntilMs = nowMs + FLUSH_BACKOFF_MS;
      return { flushedBuckets, skipped: false };
    }

    bucket.flushed += pending;
    flushedBuckets += 1;
    if (bucket.count - bucket.flushed <= 0) staging.delete(key);
  }

  return { flushedBuckets, skipped: false };
}

export interface FlushSingleBucketResult {
  /** True when the bucket's pending count was written to the store. */
  flushed: boolean;
  /** True when the flush was skipped (the DB is backed off). */
  skipped: boolean;
}

/**
 * Write-through flush of ONE staging bucket — the bucket for a
 * just-completed send. Unlike `flushUsageBuckets` it is NOT throttled
 * to once a minute: the bulk throttle is what makes the usage count
 * lag ~1 message behind, because a usage read after the send may be
 * served by a different server instance whose in-memory staging is
 * empty, so only the durable `usage_events` row is current there.
 * Flushing this bucket immediately is what makes the count read back
 * current right after a send.
 *
 * Only the named bucket is written — other callers' / scopes'
 * buckets still ride the 1-minute bulk flush, so a send costs one
 * extra RPC, not a full sweep. The 10-minute backoff after a failed
 * flush is still respected (a dead DB must not be retried on every
 * send), and a failed write leaves the counts staged, so the same
 * instance still reports them via `unflushedTodayCounts`. Never
 * throws. It does not touch the bulk throttle's clock: the bulk
 * throttle still governs bulk passes.
 */
export async function flushUsageBucketNow(
  flushOne: FlushOneBucket,
  callerKey: string,
  scope: UsageScope,
  hourStart: string,
  nowMs: number = Date.now()
): Promise<FlushSingleBucketResult> {
  if (nowMs < unavailableUntilMs) return { flushed: false, skipped: true };

  const key = bucketKey(callerKey, scope, hourStart);
  const bucket = staging.get(key);
  const pending = bucket ? bucket.count - bucket.flushed - bucket.claimed : 0;
  if (!bucket || pending <= 0) {
    return { flushed: false, skipped: false };
  }
  bucket.claimed += pending;

  let ok = false;
  try {
    ok = await flushOne({
      callerKey,
      scope,
      hourStart,
      count: pending,
    });
  } catch {
    ok = false;
  }

  bucket.claimed -= pending;
  if (!ok) {
    // Same backoff as the bulk flush: stop trying for a while.
    unavailableUntilMs = nowMs + FLUSH_BACKOFF_MS;
    return { flushed: false, skipped: false };
  }

  bucket.flushed += pending;
  if (bucket.count - bucket.flushed <= 0) staging.delete(key);
  return { flushed: true, skipped: false };
}
