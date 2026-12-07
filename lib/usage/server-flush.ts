import type { SupabaseClient } from "@supabase/supabase-js";

import {
  flushUsageBucketNow,
  flushUsageBuckets,
  hourStartIso,
} from "./meter.ts";
import type { UsageFlushRow, UsageScope } from "./meter.ts";
import { serviceSupabase } from "../supabase/server.ts";

/**
 * Resolve the Supabase client a usage flush writes through, or null.
 *
 * B-P2-1 (migration 0031): `increment_usage` is executable only by
 * the service role — the anon/authenticated grants are revoked, so
 * the old client (the caller's authed client, or the anon-key client
 * for guests) can no longer call the RPC at all. The flush is
 * server-side only and the RPC is SECURITY DEFINER, so it goes
 * through the service-role client instead. When the service key is
 * not configured there is nothing to flush to and the call is a
 * no-op — same as today when Supabase is unconfigured; a failed
 * write leaves the count staged in memory, so the same instance
 * still reports it and the bulk flush retries later.
 */
function resolveFlushClient(): SupabaseClient | null {
  return serviceSupabase;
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
  // `request` is kept so the seven route call sites are unchanged;
  // the flush client no longer derives from the caller (B-P2-1).
  void request;
  const client = resolveFlushClient();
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
  // `request` is kept so the chat route call site is unchanged; the
  // flush client no longer derives from the caller (B-P2-1).
  void request;
  const client = resolveFlushClient();
  if (!client) return;

  void flushUsageBucketNow(
    makeIncrementUsageSink(client),
    callerKey,
    scope,
    hourStartIso(now)
  ).catch(() => undefined);
}
