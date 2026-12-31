import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import { getAuthedCaller } from "@/lib/supabase/server-user.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SPACES_PER_USER = 20;
const MAX_SPACE_NAME_LENGTH = 80;
const MAX_SPACE_INSTRUCTIONS_LENGTH = 4000;

function spacesError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export interface SpaceRow {
  id: string;
  user_id: string;
  name: string;
  instructions: string | null;
  created_at: string;
  updated_at: string;
}

export function spaceRowToSpace(
  row: SpaceRow,
  conversationCount: number
) {
  return {
    id: row.id,
    name: row.name,
    instructions: row.instructions ?? "",
    conversationCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** GET /api/spaces — the caller's spaces with conversation counts. */
export async function GET(request: Request) {
  // Audit 2026-12-31 M5: authed GET had no rate limiter (DB
  // hammering by a signed-in caller). 30/min matches other status
  // reads and runs before auth so the IP bucket absorbs floods.
  const limited = await enforceRateLimit(request, "spaces-list", 30, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return spacesError(401, "Sign in to use Spaces.");
  }

  const { data: spaces, error } = await caller.client
    .from("spaces")
    .select("id, user_id, name, instructions, created_at, updated_at")
    .eq("user_id", caller.userId)
    .order("updated_at", { ascending: false });

  if (error || !spaces) {
    console.error("Spaces list failed:", error);
    return spacesError(500, "Could not load Spaces.");
  }

  // One query for all membership counts (a per-space count would be
  // N+1). RLS on space_conversations already limits rows to spaces
  // the caller owns, but scope the ids explicitly anyway.
  const spaceIds = (spaces as SpaceRow[]).map((space) => space.id);
  let counts = new Map<string, number>();
  let memberships: Array<{ spaceId: string; conversationId: string }> = [];
  if (spaceIds.length > 0) {
    const { data: links, error: linksError } = await caller.client
      .from("space_conversations")
      .select("space_id, conversation_id")
      .in("space_id", spaceIds);
    if (linksError) {
      console.error("Space membership counts failed:", linksError);
    } else {
      counts = new Map<string, number>();
      memberships = ((links ?? []) as Array<{
        space_id: string;
        conversation_id: string;
      }>).map((link) => {
        counts.set(link.space_id, (counts.get(link.space_id) ?? 0) + 1);
        return {
          spaceId: link.space_id,
          conversationId: link.conversation_id,
        };
      });
    }
  }

  return NextResponse.json({
    spaces: (spaces as SpaceRow[]).map((space) =>
      spaceRowToSpace(space, counts.get(space.id) ?? 0)
    ),
    memberships,
  });
}

/** POST /api/spaces — create a Space. Cap: 20 per user. */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, "spaces", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return spacesError(401, "Sign in to use Spaces.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return spacesError(400, "Send a JSON body with a name.");
  }
  const record = (body ?? {}) as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!name) {
    return spacesError(400, "Give the Space a name.");
  }
  if (name.length > MAX_SPACE_NAME_LENGTH) {
    return spacesError(
      400,
      `Name must be ${MAX_SPACE_NAME_LENGTH} characters or fewer.`
    );
  }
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

  const { data: existing, error: countError } = await caller.client
    .from("spaces")
    .select("id")
    .eq("user_id", caller.userId);
  if (countError) {
    console.error("Spaces cap check failed:", countError);
    return spacesError(500, "Could not create the Space. Try again.");
  }
  if ((existing?.length ?? 0) >= MAX_SPACES_PER_USER) {
    return spacesError(
      400,
      `You can have ${MAX_SPACES_PER_USER} Spaces. Delete one first.`
    );
  }

  const { data, error } = await caller.client
    .from("spaces")
    .insert({
      user_id: caller.userId,
      name,
      instructions: instructions || null,
    })
    .select("id, user_id, name, instructions, created_at, updated_at")
    .single();

  if (error || !data) {
    console.error("Space create failed:", error);
    return spacesError(500, "Could not create the Space. Try again.");
  }

  return NextResponse.json(
    { space: spaceRowToSpace(data as SpaceRow, 0) },
    { status: 201 }
  );
}
