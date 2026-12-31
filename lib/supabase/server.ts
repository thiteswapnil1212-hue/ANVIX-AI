import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-side Supabase helpers for API routes.
 *
 * Two clients, two jobs — do not mix them up:
 * - `getServerSupabase()` (anon key): verifies the caller's access token
 *   with Supabase Auth. It can never read another user's rows.
 * - `createAuthedServerClient(token)`: the same anon key plus the
 *   caller's `Authorization: Bearer <token>` header, so PostgREST runs
 *   as that user and RLS allows exactly their own rows. This is how a
 *   route reads the caller's BYOK key without needing the service
 *   role key.
 *
 * Service-role scope (audit 2026-12-31 D1 — the old "share lookups
 * only" claim was stale): `serviceSupabase` bypasses RLS and is
 * used by share lookups (exact token), account deletion, telegram
 * webhook RPCs, api-keys last-used touch, usage increment RPC,
 * google callback, and tasks/run. Every use MUST narrow to the
 * exact row/caller it is entitled to; never add a broad query.
 * This module is the single auth-boundary implementation:
 * server-auth.ts, server-user.ts, notify/auth.ts and rate-limit.ts
 * delegate token verification / authed-client creation here.
 *
 * Every helper returns null instead of throwing when Supabase is not
 * configured on the deployment, so routes answer 401 / NOT_CONFIGURED
 * instead of silently serving a guest.
 */

let serverSupabase: SupabaseClient | null | undefined;

export function getServerSupabase(): SupabaseClient | null {
  if (serverSupabase !== undefined) return serverSupabase;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  try {
    serverSupabase = url && anonKey ? createClient(url, anonKey) : null;
  } catch {
    serverSupabase = null;
  }
  return serverSupabase;
}

/** The Bearer token on a request, or "" when absent. */
export function getBearerToken(request: Request): string {
  const auth = request.headers.get("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
}

// Never let token verification stall a request: fail open (null user).
const VERIFY_TIMEOUT_MS = 2000;

/** Returns the Supabase user id for a valid access token, else null. */
export async function verifyAccessToken(token: string): Promise<string | null> {
  const client = getServerSupabase();
  if (!client || !token) return null;

  try {
    const userId = await Promise.race([
      client.auth
        .getUser(token)
        .then(({ data }) => data.user?.id ?? null),
      new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), VERIFY_TIMEOUT_MS)
      ),
    ]);
    return userId;
  } catch {
    return null;
  }
}

/**
 * A client that acts as the caller (RLS sees their uid). Returns null
 * when Supabase is unconfigured or no token was supplied.
 */
export function createAuthedServerClient(
  accessToken: string
): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey || !accessToken) return null;

  try {
    return createClient(url, anonKey, {
      global: {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch {
    return null;
  }
}

/**
 * Server-only Supabase client (service role).
 *
 * This key bypasses row-level security, so it must NEVER ship to
 * the browser. Known narrowed uses are listed in the header.
 * When env vars are missing, `serviceSupabase` is null and routes
 * that need it must fail closed (503), never fail open.
 */

/**
 * Build a service-role client from explicit values, or null when they
 * are missing or unusable. Split out from the module-level singleton
 * so it is unit-testable without env vars.
 */
export function createServiceClient(
  supabaseUrl: string | undefined,
  supabaseServiceRoleKey: string | undefined
): SupabaseClient | null {
  if (!supabaseUrl || !supabaseServiceRoleKey) return null;

  try {
    return createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  } catch {
    return null;
  }
}

const serviceUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const serviceSupabase: SupabaseClient | null = createServiceClient(
  serviceUrl,
  serviceRoleKey
);

/** True when the service-role client is configured. */
export function isServiceSupabaseConfigured(): boolean {
  return serviceSupabase !== null;
}
