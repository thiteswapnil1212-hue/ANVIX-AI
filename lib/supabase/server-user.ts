import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createAuthedServerClient,
  createServiceClient,
  getBearerToken,
  verifyAccessToken,
} from "./server.ts";

/**
 * Caller identity for routes using the getAuthedCaller shape.
 * Implementation delegates to `./server.ts` (single auth
 * boundary, audit D1).
 */

export interface AuthedCaller {
  userId: string;
  client: SupabaseClient;
}

export async function getAuthedCaller(
  request: Request
): Promise<AuthedCaller | null> {
  const token = getBearerToken(request);
  if (!token) return null;
  const client = createAuthedServerClient(token);
  if (!client) return null;
  const userId = await verifyAccessToken(token).catch(() => null);
  return userId ? { userId, client } : null;
}

/**
 * Optional service-role client (bypasses RLS) for the Google OAuth
 * callback, which arrives with no Bearer token — user id comes
 * from HMAC-signed state. NOTE (audit D2, cross-lane): state must
 * also be bound to the initiating browser session; that fix lives
 * in lib/google + the callback route, not here.
 */
export function getServiceClient(): SupabaseClient | null {
  return createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}
