import type { SupabaseClient } from "@supabase/supabase-js";

import {
  flushUsageBucketNow,
  flushUsageBuckets,
  hourStartIso,
} from "./meter.ts";
import type { UsageFlushRow, UsageScope } from "./meter.ts";
import {
  createAuthedServerClient,
  getBearerToken,
  getServerSupabase,
} from "../supabase/server.ts";

/** Resolve the Supabase client a usage flush writes through, or null. */
function resolveFlushClient(request: Request): SupabaseClient | null {
  const token = getBearerToken(request);
  return (
    (token ? createAuthedServerClient(token) : null) ?? getServerSupabase()
  );
}

/** One bucket increment written via the `increment_usage` RPC. */
function makeIncrementUsageSink(client: SupabaseClient) {
  return async (row: UsageFlushRow): Promise<boolean> => {
    try {
      const { error } = await client.rpc("increment_usage", {
        p_caller_key: row.callerKey,
        p_scope: row.scope,
        p_hour_start: row.hourStart,
        p_count: row.count,
      });
      return !error;
    } catch {
      return false;
    }
  };
}

/**
 * Fire-and-forget flush of the in-memory usage staging buckets to
 * `usage_events` (via the `increment_usage` RPC). Routes call this
 * after `recordUsage(...)`; it never blocks the response and never
 * throws. When Supabase is unconfigured there is nothing to flush to
 * and the call is a no-op. The bulk flush is throttled to once a
 * minute — for a just-completed send, use flushChatUsageWriteThrough
 * instead so the count is current on the next read.
 */
export function flushUsageInBackground(request: Request): void {
  const client = resolveFlushClient(request);
  if (!client) return;

  void flushUsageBuckets(makeIncrementUsageSink(client)).catch(
    () => undefined
  );
}

/**
 * Write-through flush for a just-completed chat send: writes that
 * send's own staging bucket to `usage_events` immediately, bypassing
 * the 1-minute bulk-flush throttle. Fire-and-forget — it never blocks
 * the response and never throws; the RPC lands while the model
 * streams, so a usage read after the answer is current even when
 * served by a different server instance (whose in-memory staging
 * never saw this send). A failed write leaves the count staged, so
 * the same instance still reports it; the bulk flush retries later.
 * When Supabase is unconfigured the call is a no-op.
 */
export function flushChatUsageWriteThrough(
  request: Request,
  callerKey: string,
  scope: UsageScope,
  now: Date = new Date()
): void {
  const client = resolveFlushClient(request);
  if (!client) return;

  void flushUsageBucketNow(
    makeIncrementUsageSink(client),
    callerKey,
    scope,
    hourStartIso(now)
  ).catch(() => undefined);
}
