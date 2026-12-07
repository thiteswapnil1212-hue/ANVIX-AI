import type { SupabaseClient } from "@supabase/supabase-js";

import {
  expiryFromOption,
  generateShareToken,
  type ShareExpiryOption,
  type SharePermission,
  type ShareRecord,
  type ShareResourceType,
} from "./share.ts";

/**
 * Owner-side share management, via the browser Supabase client.
 *
 * The owner-only RLS policies on `public.shares` do the access
 * control here: a caller can only ever create, list or revoke their
 * own rows. Every function returns null / false (never throws) when
 * Supabase is unconfigured or the shares table does not exist yet,
 * so the UI can show an honest "sharing unavailable" state.
 */

export interface CreateShareInput {
  ownerId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  permission: SharePermission;
  expiry: ShareExpiryOption["id"];
}

/** Create a share link for one of the caller's own chats / projects. */
export async function createShare(
  client: SupabaseClient,
  input: CreateShareInput
): Promise<ShareRecord | null> {
  // B-P2-2 (2026-12-07): the `shares` RLS policy checks owner_id
  // only, so without this the insert would happily point a share at
  // any conversation/project UUID the caller guessed. Verify the
  // resource belongs to the caller first, through the same browser
  // client — its owner-only read policies mean a foreign id returns
  // no row, exactly like a missing one, so "not mine" and "does not
  // exist" are indistinguishable here and both refuse the share.
  // (The DB half of this gap is migration 0034, which hardens the
  // messages / rag_documents / projects policies; the shares policy
  // itself is deliberately untouched — see that file's header.)
  //
  // Narrow race, stated plainly: a conversation that exists only
  // locally (cloud sync has not landed its row yet) also reads as
  // "not owned", so creating its share fails with the visible
  // "Could not create the link" error until the sync lands — retry
  // then. A share pointing at an unsynced conversation would be a
  // dead link anyway (loadSharedChat finds no conversation row).
  const owned = await resourceBelongsToCaller(
    client,
    input.resourceType,
    input.resourceId,
    input.ownerId
  );
  if (!owned) {
    console.warn(
      "Unable to create share: the resource does not belong to the caller."
    );
    return null;
  }

  const { data, error } = await client
    .from("shares")
    .insert({
      owner_id: input.ownerId,
      resource_type: input.resourceType,
      resource_id: input.resourceId,
      token: generateShareToken(),
      permission: input.permission,
      expires_at: expiryFromOption(input.expiry),
      revoked: false,
    })
    .select(
      "id, owner_id, resource_type, resource_id, token, permission, expires_at, revoked, created_at"
    )
    .single();

  if (error || !data) {
    console.warn("Unable to create share.", error);
    return null;
  }

  return data as ShareRecord;
}

/** True only when the resource row exists AND belongs to the caller. */
async function resourceBelongsToCaller(
  client: SupabaseClient,
  resourceType: ShareResourceType,
  resourceId: string,
  ownerId: string
): Promise<boolean> {
  // Shares point at chats (conversations) or generated projects;
  // both tables carry the owner's id in `user_id`.
  const table = resourceType === "project" ? "projects" : "conversations";
  const { data, error } = await client
    .from(table)
    .select("id")
    .eq("user_id", ownerId)
    .eq("id", resourceId)
    .maybeSingle();

  if (error || !data) return false;
  return true;
}

/** The caller's live + revoked shares for one resource, newest first. */
export async function listSharesForResource(
  client: SupabaseClient,
  ownerId: string,
  resourceType: ShareResourceType,
  resourceId: string
): Promise<ShareRecord[] | null> {
  const { data, error } = await client
    .from("shares")
    .select(
      "id, owner_id, resource_type, resource_id, token, permission, expires_at, revoked, created_at"
    )
    .eq("owner_id", ownerId)
    .eq("resource_type", resourceType)
    .eq("resource_id", resourceId)
    .order("created_at", { ascending: false });

  if (error || !data) {
    console.warn("Unable to list shares.", error);
    return null;
  }

  return data as ShareRecord[];
}

/** Revoke one of the caller's shares. The link stops working at once. */
export async function revokeShare(
  client: SupabaseClient,
  ownerId: string,
  shareId: string
): Promise<boolean> {
  const { error } = await client
    .from("shares")
    .update({ revoked: true })
    .eq("id", shareId)
    .eq("owner_id", ownerId);

  if (error) {
    console.warn("Unable to revoke share.", error);
    return false;
  }
  return true;
}

/** How many abuse reports a share has (owner view; 0 when unavailable). */
export async function countShareReports(
  client: SupabaseClient,
  shareId: string
): Promise<number> {
  const { count, error } = await client
    .from("share_reports")
    .select("id", { count: "exact", head: true })
    .eq("share_id", shareId);

  if (error) return 0;
  return count ?? 0;
}
