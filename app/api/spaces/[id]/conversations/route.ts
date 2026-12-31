import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import { getAuthedCaller } from "@/lib/supabase/server-user.ts";
import { logApiError } from "@/app/api/_lib/structured-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function spacesError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST /api/spaces/[id]/conversations — move a chat into this Space.
 * v1 is single-membership: linking a conversation first removes its
 * other Space links (the table allows many-to-many, the UI offers
 * one). Both the Space and the conversation must be the caller's —
 * the RLS policy on `space_conversations` enforces it too, but the
 * route checks first so a foreign id gets a clean 404, not a
 * bare RLS rejection.
 */
export async function POST(request: Request, context: RouteContext) {
  const limited = await enforceRateLimit(request, "spaces", 20, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return spacesError(401, "Sign in to use Spaces.");
  }
  const { id: spaceId } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return spacesError(400, "Send a JSON body with conversationId.");
  }
  const conversationId =
    (body as { conversationId?: unknown } | null)?.conversationId;
  if (typeof conversationId !== "string" || !conversationId.trim()) {
    return spacesError(400, "Send the conversationId to move.");
  }

  const { data: space, error: spaceError } = await caller.client
    .from("spaces")
    .select("id")
    .eq("user_id", caller.userId)
    .eq("id", spaceId)
    .maybeSingle();
  if (spaceError || !space) {
    return spacesError(404, "That Space does not exist.");
  }

  const { data: conversation, error: convError } = await caller.client
    .from("conversations")
    .select("id")
    .eq("user_id", caller.userId)
    .eq("id", conversationId)
    .maybeSingle();
  if (convError || !conversation) {
    return spacesError(404, "That conversation does not exist.");
  }

  // Single membership: drop the conversation's other Space links.
  const { error: unlinkError } = await caller.client
    .from("space_conversations")
    .delete()
    .eq("conversation_id", conversationId);
  if (unlinkError) {
    console.error("Space unlink-before-link failed:", unlinkError);
    return spacesError(500, "Could not move the chat. Try again.");
  }

  const { error: linkError } = await caller.client
    .from("space_conversations")
    .insert({ space_id: spaceId, conversation_id: conversationId });
  if (linkError) {
    console.error("Space link failed:", linkError);
    return spacesError(500, "Could not move the chat. Try again.");
  }

  return NextResponse.json(
    { spaceId, conversationId },
    { status: 201 }
  );
}

/** DELETE /api/spaces/[id]/conversations — remove a chat from this Space. */
export async function DELETE(request: Request, context: RouteContext) {
  const limited = await enforceRateLimit(request, "spaces", 20, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return spacesError(401, "Sign in to use Spaces.");
  }
  const { id: spaceId } = await context.params;

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    // A DELETE without a body is a no-op error below, not a crash.
  }
  const conversationId =
    (body as { conversationId?: unknown } | null)?.conversationId;
  if (typeof conversationId !== "string" || !conversationId.trim()) {
    return spacesError(400, "Send the conversationId to remove.");
  }

  // Audit 2026-12-31 L4: check ownership like POST does (space AND
  // conversation must be the caller's) instead of relying on RLS
  // alone, and report honestly whether a link was actually removed.
  const { data: space, error: spaceError } = await caller.client
    .from("spaces")
    .select("id")
    .eq("user_id", caller.userId)
    .eq("id", spaceId)
    .maybeSingle();
  if (spaceError || !space) {
    return spacesError(404, "That Space does not exist.");
  }

  const { data: conversation, error: convError } = await caller.client
    .from("conversations")
    .select("id")
    .eq("user_id", caller.userId)
    .eq("id", conversationId)
    .maybeSingle();
  if (convError || !conversation) {
    return spacesError(404, "That conversation does not exist.");
  }

  const { data: removedRows, error } = await caller.client
    .from("space_conversations")
    .delete()
    .eq("space_id", spaceId)
    .eq("conversation_id", conversationId)
    .select("space_id");
  if (error) {
    logApiError(
      "spaces/conversations",
      caller.userId,
      "unlink-failed",
      error
    );
    return spacesError(500, "Could not remove the chat. Try again.");
  }

  return NextResponse.json({ removed: (removedRows?.length ?? 0) > 0 });
}
