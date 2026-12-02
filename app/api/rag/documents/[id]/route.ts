import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import { getAuthedCaller } from "@/lib/supabase/server-user.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function ragError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

type RouteContext = { params: Promise<{ id: string }> };

/**
 * DELETE /api/rag/documents/[id] — delete a document, its chunks
 * (cascade) and its stored file. Scoped to the caller's own row:
 * a foreign id returns 404, never another user's document.
 */
export async function DELETE(request: Request, context: RouteContext) {
  const limited = await enforceRateLimit(request, "rag-delete", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return ragError(401, "Sign in to use your documents.");
  }
  const { id } = await context.params;

  const { data: document, error: loadError } = await caller.client
    .from("rag_documents")
    .select("id, file_path")
    .eq("user_id", caller.userId)
    .eq("id", id)
    .maybeSingle();

  if (loadError || !document) {
    return ragError(404, "That document does not exist.");
  }

  const { error: deleteError } = await caller.client
    .from("rag_documents")
    .delete()
    .eq("user_id", caller.userId)
    .eq("id", id);

  if (deleteError) {
    console.error("RAG document delete failed:", deleteError);
    return ragError(500, "Could not delete the document. Try again.");
  }

  // The stored file is not cascaded — remove it explicitly. A failure
  // here leaves an orphaned private file (never user-visible); the
  // document row itself is already gone, so the delete still succeeds.
  const filePath = (document as { file_path?: string | null }).file_path;
  if (filePath) {
    const { error: storageError } = await caller.client.storage
      .from("user-files")
      .remove([filePath]);
    if (storageError) {
      console.error(
        `RAG document ${id} file removal failed (orphaned file):`,
        storageError
      );
    }
  }

  return NextResponse.json({ deleted: true });
}
