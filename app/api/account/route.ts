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
 * - Step (b) is fail-closed too (B-P1-4): `listStoragePaths`
 *   distinguishes "listed, genuinely empty" from "list failed"
 *   and from "hit the path/depth cap" in its return type. A list
 *   error aborts with 500 "account unchanged, try again" — it
 *   must never read as "no files" and let the irreversible
 *   deleteUser run while files survive orphaned. The caps abort
 *   with an honest 500 instead of silently truncating the list
 *   and deleting only part of the user's files. (Unreachable via
 *   the app today — RAG caps at 10 documents per user, paths are
 *   2 levels deep — but the route must not depend on that.)
 * - Step (b2) is the B-P2-3 anonymisation: `share_comments` the
 *   user left on OTHER people's shares survive (deleting them
 *   would alter other people's shares), but their `author_name`
 *   is set to "Anonymous" before deleteUser — the deletion UI
 *   promises "Comments you left on other people's shares stay,
 *   with your name removed." It runs before (c) because the
 *   cascade nulls `author_user_id`, after which these rows are
 *   unfindable by user id. It is deliberately defensive, not
 *   fail-closed: if the live `share_comments` is still the dead
 *   0007 shape (no `author_user_id` column — F0 verdict owed,
 *   migration 0029 not yet applied live), the update errors and
 *   the route logs it and continues. A surviving display name is
 *   low-sensitivity, and blocking an account deletion over a
 *   comments-table shape mismatch would be worse. Once the F0
 *   verdict confirms the canonical shape live (and 0029 has
 *   applied), this step is exact.
 */

const MAX_STORAGE_PATHS = 1000;

function accountError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Storage-list outcome — the distinction B-P1-4 exists for:
 * - `ok`: the prefix was fully listed; `paths` may be empty (the
 *   user genuinely has no files) or hold every object path.
 * - `list-error`: a Storage list call errored (or returned no
 *   data). This is NOT "no files" — the caller must abort, never
 *   proceed to deleteUser.
 * - `truncated`: the walk hit the path cap or the depth limit, so
 *   the list is incomplete. The caller must abort with an honest
 *   error, never delete only the paths it happened to collect.
 */
type StorageListResult =
  | { status: "ok"; paths: string[] }
  | { status: "list-error" }
  | { status: "truncated" };

/**
 * Recursively collect every object path under a storage prefix.
 * Fail-closed: any list error, or hitting the caps, is reported
 * in the return type instead of silently returning a partial (or
 * empty) list.
 */
async function listStoragePaths(
  client: SupabaseClient,
  prefix: string,
  depth = 0
): Promise<StorageListResult> {
  if (depth > 4) return { status: "truncated" };
  const { data, error } = await client.storage
    .from("user-files")
    .list(prefix, { limit: 1000 });
  if (error || !data) return { status: "list-error" };

  const paths: string[] = [];
  for (const entry of data) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    // Supabase list entries have no explicit folder flag in the
    // typed shape; entries without metadata are folders. Recurse
    // into them, collect the rest as files.
    const metadata = (entry as { metadata?: unknown }).metadata;
    if (metadata === null || metadata === undefined) {
      const sub = await listStoragePaths(client, path, depth + 1);
      if (sub.status !== "ok") return sub;
      paths.push(...sub.paths);
    } else {
      paths.push(path);
    }
    if (paths.length >= MAX_STORAGE_PATHS) {
      return { status: "truncated" };
    }
  }
  return { status: "ok", paths };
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

  // (b) Storage objects under <userId>/ (not cascaded). Fail
  // closed: a list error or a hit cap aborts BEFORE the
  // irreversible deleteUser — a failed list must never read as
  // "no files", and a truncated list must never delete only part
  // of the user's files.
  try {
    const listed = await listStoragePaths(service, userId);
    if (listed.status === "list-error") {
      console.error(
        "Account delete: storage list failed for user",
        userId
      );
      return accountError(
        500,
        "Account deletion did not complete — your account is unchanged. Try again."
      );
    }
    if (listed.status === "truncated") {
      console.error(
        "Account delete: storage list hit the path/depth cap for user",
        userId
      );
      return accountError(
        500,
        "Account deletion did not complete — your account is unchanged. Your stored files could not be fully listed, so nothing was deleted."
      );
    }
    const paths = listed.paths;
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

  // (b2) Anonymise the caller's comments on OTHER people's shares
  // (B-P2-3): they survive deletion, but with the name removed —
  // the deletion UI promises exactly that. This must run BEFORE
  // deleteUser: the cascade nulls author_user_id, after which
  // these rows are unfindable by user id. Defensive, not
  // fail-closed (see the header): a shape-mismatch error is
  // logged and deletion continues.
  const { error: anonymiseError } = await service
    .from("share_comments")
    .update({ author_name: "Anonymous" })
    .eq("author_user_id", userId);
  if (anonymiseError) {
    console.error(
      "Account delete: share_comments anonymisation failed for user",
      userId,
      anonymiseError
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
