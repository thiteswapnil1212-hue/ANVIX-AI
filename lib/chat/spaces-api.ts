/**
 * Spaces — browser API client (Wave 2).
 *
 * Thin fetch wrappers over /api/spaces, using the session's Bearer
 * token (getAuthHeaders), the same shape as the tasks section's
 * calls. Every function returns the parsed payload or throws an
 * Error with the route's message — ChatLayout renders it.
 */

import { getAuthHeaders } from "@/lib/api/auth-headers";

export interface Space {
  id: string;
  name: string;
  instructions: string;
  conversationCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SpaceMembership {
  spaceId: string;
  conversationId: string;
}

function isSpace(value: unknown): value is Space {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.name === "string" &&
    typeof record.instructions === "string" &&
    typeof record.conversationCount === "number" &&
    typeof record.createdAt === "string" &&
    typeof record.updatedAt === "string"
  );
}

function isMembership(value: unknown): value is SpaceMembership {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.spaceId === "string" &&
    typeof record.conversationId === "string"
  );
}

async function readPayload(response: Response): Promise<{
  space?: Space;
  spaces?: Space[];
  memberships?: SpaceMembership[];
  error?: string;
}> {
  try {
    const raw = (await response.json()) as Record<string, unknown>;
    // Validate payload shapes instead of casting (audit L5).
    return {
      space: isSpace(raw.space) ? raw.space : undefined,
      spaces: Array.isArray(raw.spaces)
        ? raw.spaces.filter(isSpace)
        : undefined,
      memberships: Array.isArray(raw.memberships)
        ? raw.memberships.filter(isMembership)
        : undefined,
      error: typeof raw.error === "string" ? raw.error : undefined,
    };
  } catch {
    return { error: "The server returned an unreadable response." };
  }
}

function throwOnError(response: Response, payload: { error?: string }) {
  if (!response.ok) {
    throw new Error(payload.error ?? "Request failed. Try again.");
  }
}

export async function fetchSpaces(): Promise<{
  spaces: Space[];
  memberships: SpaceMembership[];
}> {
  const headers = await getAuthHeaders();
  const response = await fetch("/api/spaces", { headers });
  const payload = await readPayload(response);
  throwOnError(response, payload);
  return {
    spaces: payload.spaces ?? [],
    memberships: payload.memberships ?? [],
  };
}

export async function createSpace(input: {
  name: string;
  instructions?: string;
}): Promise<Space> {
  const headers = await getAuthHeaders();
  const response = await fetch("/api/spaces", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = await readPayload(response);
  throwOnError(response, payload);
  if (!payload.space) throw new Error("The Space was not created.");
  return payload.space;
}

export async function updateSpace(
  id: string,
  input: { name?: string; instructions?: string }
): Promise<Space> {
  const headers = await getAuthHeaders();
  const response = await fetch(`/api/spaces/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = await readPayload(response);
  throwOnError(response, payload);
  if (!payload.space) throw new Error("The Space was not updated.");
  return payload.space;
}

export async function deleteSpace(id: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`/api/spaces/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers,
  });
  const payload = await readPayload(response);
  throwOnError(response, payload);
}

export async function moveConversationToSpace(
  spaceId: string,
  conversationId: string
): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`/api/spaces/${encodeURIComponent(spaceId)}/conversations`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId }),
  });
  const payload = await readPayload(response);
  throwOnError(response, payload);
}

export async function removeConversationFromSpace(
  spaceId: string,
  conversationId: string
): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`/api/spaces/${encodeURIComponent(spaceId)}/conversations`, {
    method: "DELETE",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId }),
  });
  const payload = await readPayload(response);
  throwOnError(response, payload);
}
