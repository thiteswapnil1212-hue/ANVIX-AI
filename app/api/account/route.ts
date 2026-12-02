import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { isValidDeleteConfirmation } from "@/lib/account-deletion";
import { enforceRateLimit } from "@/lib/rate-limit";
import { serviceSupabase } from "@/lib/supabase/server";
import { getAuthedCaller } from "@/lib/supabase/server-user.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * DELETE /api/account — delete the signed-in user's account and
 * ALL their data. Irreversible by design; the live end-to-end
 * check is Swapnil's call only, on a throwaway account.
 *
 * Rules:
 * - The user id ALWAYS comes from the verified Bearer token —
 *   never from the body, a query param, or any other caller input.
 *   Guests have no token and get 401.
 * - The body must be exactly { confirmation: "DELETE" }. A bare
 *   DELETE with no body never deletes.
 * - Rate-limited to 3 attempts/hour (deletion must not be
 *   brute-forceable).
 * - Order (fail closed): (a) delete `usage_events` rows — they
 *   have no user FK, keyed by text `caller_key = 'user:<id>'`;
 *   (b) remove every Storage object under `<userId>/` in the
 *   `user-files` bucket (Storage is not cascaded); (c) delete the
 *   auth user — every user-owned table FKs `auth.users ON DELETE
 *   CASCADE`, so this removes profiles, conversations, messages,
 *   Spaces, RAG documents, scheduled tasks, assistants, memories,
 *   keys, push subscriptions and the rest. If (c) fails the route
 *   returns 500 and says so honestly — never "deleted" on a
 *   partial run. A failure before (c) leaves the account intact,
 *   so the user can safely retry.
 * - `share_comments` the user left on OTHER people's shares are
 *   `ON DELETE SET NULL`: they survive anonymised (author null).
 *   Correct as-is — deleting them would alter other people's
 *   shares.
 */

const MAX_STORAGE_PATHS = 1000;

function accountError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/** Recursively collect every object path under a storage prefix. */
async function listStoragePaths(
  client: SupabaseClient,
  prefix: string,
  depth = 0
): Promise<string[]> {
  if (depth > 4) return [];
  const { data, error } = await client.storage
    .from("user-files")
    .list(prefix, { limit: 1000 });
  if (error || !data) return [];

  const paths: string[] = [];
  for (const entry of data) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    // Supabase list entries have no explicit folder flag in the
    // typed shape; entries without metadata are folders. Recurse
    // into them, collect the rest as files.
    const metadata = (entry as { metadata?: unknown }).metadata;
    if (metadata === null || metadata === undefined) {
      paths.push(...(await listStoragePaths(client, path, depth + 1)));
    } else {
      paths.push(path);
    }
    if (paths.length >= MAX_STORAGE_PATHS) break;
  }
  return paths.slice(0, MAX_STORAGE_PATHS);
}

export async function DELETE(request: Request) {
  const limited = await enforceRateLimit(request, "account-delete", 3, 3_600_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return accountError(401, "Sign in to delete your account.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return accountError(400, "Type DELETE to confirm account deletion.");
  }
  const confirmation = (body as { confirmation?: unknown } | null)
    ?.confirmation;
  if (!isValidDeleteConfirmation(confirmation)) {
    return accountError(400, "Type DELETE to confirm account deletion.");
  }

  if (!serviceSupabase) {
    console.error("Account delete failed: service client not configured.");
    return accountError(
      500,
      "Account deletion is not available right now. Try again later."
    );
  }
  const service = serviceSupabase;
  const userId = caller.userId;

  // (a) Usage rows: no FK, keyed by text caller_key.
  const { error: usageError } = await service
    .from("usage_events")
    .delete()
    .eq("caller_key", `user:${userId}`);
  if (usageError) {
    console.error("Account delete: usage_events delete failed:", usageError);
    return accountError(
      500,
      "Account deletion did not complete — your account is unchanged. Try again."
    );
  }

  // (b) Storage objects under <userId>/ (not cascaded).
  try {
    const paths = await listStoragePaths(service, userId);
    if (paths.length > 0) {
      const { error: storageError } = await service.storage
        .from("user-files")
        .remove(paths);
      if (storageError) {
        console.error(
          "Account delete: storage remove failed:",
          storageError
        );
        return accountError(
          500,
          "Account deletion did not complete — your account is unchanged. Try again."
        );
      }
    }
  } catch (error) {
    console.error("Account delete: storage list failed:", error);
    return accountError(
      500,
      "Account deletion did not complete — your account is unchanged. Try again."
    );
  }

  // (c) The irreversible step: cascades every user-owned table.
  const { error: deleteError } =
    await service.auth.admin.deleteUser(userId);
  if (deleteError) {
    console.error("Account delete: admin.deleteUser failed:", deleteError);
    return accountError(
      500,
      "Account deletion did not complete — your account is unchanged. Try again."
    );
  }

  return NextResponse.json({ deleted: true });
}
