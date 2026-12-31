import type { SupabaseClient } from "@supabase/supabase-js";

import {
  aggregateTodayUsage,
  DAILY_FREE_ALLOWANCE,
  isOverDailyAllowance,
  utcDayIso,
  type UsageScope,
} from "../../../lib/usage/meter.ts";

/**
 * Daily free-allowance enforcement for shared-key callers
 * (audit 2026-12-31 U1, integration lane 1).
 *
 * The meter (`lib/usage/meter.ts`) used to be display-only: the
 * allowance numbers were shown in Settings but no route rejected
 * past them, so one account could burn the whole shared Gemini
 * quota. Routes now call `enforceDailyAllowance` after validation
 * + key resolution and before recording the attempt / calling the
 * provider. Callers running on their own key (BYOK) are exempt —
 * the route decides that from the resolved key source and simply
 * does not call this for them.
 *
 * Count source: today's `usage_events` hourly rows for
 * `user:<id>` plus this instance's unflushed staging counts (the
 * same merge `/api/usage` shows), so the enforced number matches
 * the displayed meter. "Today" is the UTC calendar day, matching
 * the meter.
 *
 * Failure mode is fail-OPEN with a server log: if the usage read
 * fails (table missing, DB down) the request proceeds. Blocking
 * every chat because the meter table is unreachable would turn a
 * metering outage into a product outage; the per-minute rate
 * limits still bound abuse in that window.
 */

export interface DailyAllowanceCheck {
  over: boolean;
  used: number;
  limit: number;
  /** "db" when the count was read; "unavailable" = fail-open. */
  source: "db" | "unavailable";
}

const SCOPE_NOUN: Record<UsageScope, string> = {
  chat: "chat messages",
  build: "builds",
  agent: "agent runs",
  generate: "generations",
  mcp: "connected-tool calls",
};

/** Scopes where adding an own Gemini key lifts the limit. */
const BYOK_LIFTS: Record<UsageScope, boolean> = {
  chat: true,
  build: false,
  agent: true,
  generate: false,
  mcp: false,
};

export async function checkDailyAllowance(
  client: SupabaseClient | null,
  userId: string,
  scope: UsageScope,
  now: Date = new Date()
): Promise<DailyAllowanceCheck> {
  const limit = DAILY_FREE_ALLOWANCE[scope];
  if (!client || !userId) {
    return { over: false, used: 0, limit, source: "unavailable" };
  }
  const dayIso = utcDayIso(now);
  const identity = `user:${userId}`;
  try {
    const { data, error } = await client
      .from("usage_events")
      .select("scope, hour_start, request_count")
      .eq("caller_key", identity)
      .gte("hour_start", `${dayIso}T00:00:00.000Z`);
    if (error || !Array.isArray(data)) {
      console.warn(
        "[ANVIX usage] Daily-allowance read failed; failing open.",
        error?.code ?? ""
      );
      return { over: false, used: 0, limit, source: "unavailable" };
    }
    const totals = aggregateTodayUsage(
      data as Array<{
        scope: string;
        hour_start: string;
        request_count: number;
      }>,
      identity,
      dayIso
    );
    const used = totals[scope];
    return {
      over: isOverDailyAllowance(scope, used),
      used,
      limit,
      source: "db",
    };
  } catch (error) {
    console.warn(
      "[ANVIX usage] Daily-allowance read threw; failing open.",
      error instanceof Error ? error.message : ""
    );
    return { over: false, used: 0, limit, source: "unavailable" };
  }
}

/** Seconds until the next UTC midnight (allowance reset). */
export function secondsToUtcMidnight(now: Date = new Date()): number {
  const next = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1
  );
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

export function dailyAllowanceErrorBody(
  scope: UsageScope,
  check: DailyAllowanceCheck,
  now: Date = new Date()
): Record<string, unknown> {
  return {
    error:
      `You've used today's free allowance of ${check.limit} ` +
      `${SCOPE_NOUN[scope]}. It resets at midnight UTC.` +
      (BYOK_LIFTS[scope]
        ? " Add your own Gemini key in Settings to keep going today."
        : ""),
    code: "daily_allowance_exceeded",
    scope,
    used: check.used,
    limit: check.limit,
    retryAfterSeconds: secondsToUtcMidnight(now),
  };
}

/**
 * Returns a 429 Response when the caller is over today's
 * allowance, else null. Shape matches the existing usage/rate
 * errors (`{ error, retryAfterSeconds }` + `Retry-After` header),
 * extended with machine-readable `code`/`scope`/`used`/`limit`.
 */
export async function enforceDailyAllowance(
  client: SupabaseClient | null,
  userId: string,
  scope: UsageScope,
  options?: { extraBody?: Record<string, unknown> }
): Promise<Response | null> {
  const check = await checkDailyAllowance(client, userId, scope);
  if (!check.over) return null;
  const body = {
    ...dailyAllowanceErrorBody(scope, check),
    ...(options?.extraBody ?? {}),
  };
  return new Response(JSON.stringify(body), {
    status: 429,
    headers: {
      "Content-Type": "application/json",
      "Retry-After": String(body.retryAfterSeconds),
    },
  });
}
