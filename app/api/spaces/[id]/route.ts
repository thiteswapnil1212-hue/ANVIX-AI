import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import { getAuthedCaller, type AuthedCaller } from "@/lib/supabase/server-user.ts";
import { spaceRowToSpace, type SpaceRow } from "../route.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SPACE_NAME_LENGTH = 80;
const MAX_SPACE_INSTRUCTIONS_LENGTH = 4000;

function spacesError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

type RouteContext = { params: Promise<{ id: string }> };

async function loadOwnSpace(
  caller: AuthedCaller,
  id: string
): Promise<SpaceRow | null> {
  const { data, error } = await caller.client
    .from("spaces")
    .select("id, user_id, name, instructions, created_at, updated_at")
    .eq("user_id", caller.userId)
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return data as SpaceRow;
}

async function spaceConversationCount(
  caller: AuthedCaller,
  id: string
): Promise<number> {
  const { data, error } = await caller.client
    .from("space_conversations")
    .select("conversation_id")
    .eq("space_id", id);
  if (error) return 0;
  return data?.length ?? 0;
}

/** PATCH /api/spaces/[id] — rename or change instructions. */
export async function PATCH(request: Request, context: RouteContext) {
  const limited = await enforceRateLimit(request, "spaces", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return spacesError(401, "Sign in to use Spaces.");
  }
  const { id } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return spacesError(400, "Send a JSON body with the fields to change.");
  }
  const record = (body ?? {}) as Record<string, unknown>;

  const stored = await loadOwnSpace(caller, id);
  if (!stored) {
    return spacesError(404, "That Space does not exist.");
  }

  const updates: Record<string, unknown> = {};
  if (record.name !== undefined) {
    const name =
      typeof record.name === "string" ? record.name.trim() : "";
    if (!name) return spacesError(400, "Give the Space a name.");
    if (name.length > MAX_SPACE_NAME_LENGTH) {
      return spacesError(
        400,
        `Name must be ${MAX_SPACE_NAME_LENGTH} characters or fewer.`
      );
    }
    updates.name = name;
  }
  if (record.instructions !== undefined) {
    const instructions =
      typeof record.instructions === "string"
        ? record.instructions.trim()
        : "";
    if (instructions.length > MAX_SPACE_INSTRUCTIONS_LENGTH) {
      return spacesError(
        400,
        `Instructions must be ${MAX_SPACE_INSTRUCTIONS_LENGTH} characters or fewer.`
      );
    }
    updates.instructions = instructions || null;
  }

  if (Object.keys(updates).length === 0) {
    const count = await spaceConversationCount(caller, id);
    return NextResponse.json({ space: spaceRowToSpace(stored, count) });
  }

  const { data, error } = await caller.client
    .from("spaces")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("user_id", caller.userId)
    .eq("id", id)
    .select("id, user_id, name, instructions, created_at, updated_at")
    .single();

  if (error || !data) {
    console.error("Space update failed:", error);
    return spacesError(500, "Could not update the Space. Try again.");
  }

  const count = await spaceConversationCount(caller, id);
  return NextResponse.json({ space: spaceRowToSpace(data as SpaceRow, count) });
}

/**
 * DELETE /api/spaces/[id] — delete a Space.
 * `space_conversations` rows cascade; the chats themselves are NOT
 * deleted (a Space groups chats, it does not own them). RAG documents
 * in the Space keep their rows with `space_id` set to null
 * (migration 0009 `on delete set null`).
 */
export async function DELETE(request: Request, context: RouteContext) {
  const limited = await enforceRateLimit(request, "spaces", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return spacesError(401, "Sign in to use Spaces.");
  }
  const { id } = await context.params;

  const stored = await loadOwnSpace(caller, id);
  if (!stored) {
    return spacesError(404, "That Space does not exist.");
  }

  const { error } = await caller.client
    .from("spaces")
    .delete()
    .eq("user_id", caller.userId)
    .eq("id", id);

  if (error) {
    console.error("Space delete failed:", error);
    return spacesError(500, "Could not delete the Space. Try again.");
  }

  return NextResponse.json({ deleted: true });
}
