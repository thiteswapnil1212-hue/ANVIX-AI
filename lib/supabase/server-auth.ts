import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createAuthedServerClient,
  getBearerToken,
  verifyAccessToken,
} from "./server.ts";

/**
 * First-party route auth gate. Implementation lives in
 * `./server.ts` (single auth boundary, audit D1); this module
 * keeps the require-context shape routes already import.
 */

export interface AuthedServerContext {
  userId: string;
  client: SupabaseClient;
}

export async function getAuthedServerContext(
  request: Request
): Promise<AuthedServerContext | null> {
  const token = getBearerToken(request);
  if (!token) return null;
  const client = createAuthedServerClient(token);
  if (!client) return null;
  const userId = await verifyAccessToken(token).catch(() => null);
  return userId ? { userId, client } : null;
}

export async function requireAuthedServerContext(
  request: Request
): Promise<AuthedServerContext | Response> {
  const authed = await getAuthedServerContext(request).catch(() => null);
  if (authed) return authed;
  return new Response(JSON.stringify({ error: "Sign in required." }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
}
