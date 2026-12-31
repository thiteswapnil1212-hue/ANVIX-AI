import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createAuthedServerClient,
  getBearerToken,
  verifyAccessToken,
} from "../supabase/server.ts";

/**
 * Authenticated caller for notification routes — delegates to the
 * single auth boundary in lib/supabase/server.ts (audit D1).
 * Fail closed: no/invalid token means null (401 at the route).
 */

export interface AuthenticatedCaller {
  userId: string;
  client: SupabaseClient;
}

export async function getAuthenticatedCaller(
  request: Request
): Promise<AuthenticatedCaller | null> {
  const token = getBearerToken(request);
  if (!token) return null;
  const client = createAuthedServerClient(token);
  if (!client) return null;
  const userId = await verifyAccessToken(token).catch(() => null);
  return userId ? { userId, client } : null;
}

/**
 * True when a Supabase error means the notifications tables were never
 * created (run `supabase/migrations/0015_notifications_reconciliation.sql`). Routes map this to a 503
 * with a setup hint instead of a generic 500.
 */
export function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.message?.includes("does not exist") === true
  );
}
