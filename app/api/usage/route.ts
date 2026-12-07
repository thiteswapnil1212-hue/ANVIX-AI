import { NextResponse } from "next/server";

import { fetchStoredByokKey } from "@/lib/byok/key-resolution";
import {
  aggregateTodayUsage,
  buildQuotaMeters,
  utcDayIso,
} from "@/lib/usage/meter";
import { getBearerToken } from "@/lib/supabase/server";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Quota meter — `GET /api/usage` returns today's per-scope usage for
 * the signed-in caller ("used X of today's free allowance"), plus
 * whether they are running on their own key.
 *
 * Data source: the `usage_events` hourly aggregates only (the RLS
 * policy only exposes `user:<own id>` rows). There is no guest/IP
 * fallback anymore: without a session the route answers 401, and
 * when the table is missing or the DB is down it answers honestly
 * with `source: "unavailable"` and an empty meter list — never a 0
 * that would pretend no usage happened.
 *
 * The response never contains a key, a prompt, or anyone else's usage.
 */

export async function GET(request: Request) {
  // A-P2-15 (2026-12-07, audit: read-only/status routes had no rate
  // limit): the meter is the route the audit named as the realistic
  // hammering target, so it gets the same light 30/min per caller
  // as the other status routes — far above UI polling, and it runs
  // before auth so unauthenticated hammering is throttled too.
  const limited = await enforceRateLimit(request, "usage", 30, 60_000);
  if (limited) return limited;

  const authed = await requireAuthedServerContext(request);
  if (authed instanceof Response) return authed;

  const now = new Date();
  const dayIso = utcDayIso(now);
  const userId = authed.userId;
  const identity = `user:${userId}`;
  const token = getBearerToken(request);

  // A6 item 36: the two reads are independent — the stored-key
  // lookup used to wait for the usage query, so a slow
  // usage_events read delayed the whole response (and the sidebar
  // chip's "Loading usage" skeleton) by a round-trip. Start both
  // now; the key result is awaited below.
  const storedPromise = fetchStoredByokKey(userId, token);

  let meters: ReturnType<typeof buildQuotaMeters> | null = null;
  try {
    const { data, error } = await authed.client
      .from("usage_events")
      .select("scope, hour_start, request_count")
      .eq("caller_key", identity)
      .gte("hour_start", `${dayIso}T00:00:00.000Z`);

    if (!error && Array.isArray(data)) {
      const totals = aggregateTodayUsage(
        data as Array<{
          scope: string;
          hour_start: string;
          request_count: number;
        }>,
        identity,
        dayIso
      );
      meters = buildQuotaMeters(totals);
    }
  } catch {
    // Table missing / DB down: meters stays null → "unavailable".
  }

  // Own-key status so the UI can say the shared allowance doesn't
  // bind this caller.
  const stored = await storedPromise;
  const byokActive = stored !== null;

  if (!meters) {
    return NextResponse.json({
      date: dayIso,
      source: "unavailable",
      byokActive,
      meters: [],
    });
  }

  return NextResponse.json({
    date: dayIso,
    source: "db",
    byokActive,
    meters,
  });
}
