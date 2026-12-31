import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import { chunkText } from "@/lib/rag/chunk.ts";
import { embedTexts } from "@/lib/rag/embed.ts";
import { getAuthedCaller } from "@/lib/supabase/server-user.ts";
import {
  RAG_ALLOWED_EXTENSIONS,
  RAG_MAX_DOCUMENTS_PER_USER,
  RAG_MAX_FILE_BYTES,
  RAG_MAX_FILE_MB,
} from "@/lib/ui-limits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * RAG documents — upload (.txt / .md only, v1) and list.
 *
 * POST multipart: `file` + optional `spaceId`. Flow: validate →
 * upload the file to the private `user-files` bucket
 * (`<user_id>/rag/<uuid>-<name>`, owner-only RLS, migration 0011) →
 * insert `rag_documents` (status `processing`) → chunk + embed →
 * insert `rag_chunks` → status `ready`. Any failure after the row
 * exists marks it `failed` and removes partial chunks.
 *
 * Caps (Supabase free tier: 500 MB DB / 1 GB storage): 10 documents
 * per user, 1 MB per file, 200 chunks per document. PDF/DOCX are NOT
 * accepted in v1 — no text-extraction parser is installed; the route
 * says so instead of storing an unreadable file.
 * `spaceId`, when given, must be a Space the caller owns (verified
 * by an RLS read); otherwise the document is unscoped ("My
 * documents", `space_id = null`). The database enforces the same
 * rule (migration 0034: the rag_documents policy rejects a Space
 * the caller does not own), so this check is the friendly pre-upload
 * 400 — it runs before the file is stored, while the policy is the
 * backstop. Do not remove this check as "redundant": without it a
 * foreign spaceId would upload the file and only then fail at the
 * insert with a 500.
 */

// H-31: caps live in lib/ui-limits.ts so upload copy renders the
// same limits this route enforces (values unchanged).
const MAX_RAG_DOCUMENTS_PER_USER = RAG_MAX_DOCUMENTS_PER_USER;
const MAX_RAG_FILE_BYTES = RAG_MAX_FILE_BYTES;
const ALLOWED_RAG_EXTENSIONS = RAG_ALLOWED_EXTENSIONS;

function ragError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

function documentShape(row: {
  id: string;
  title: string;
  source_type: string;
  status: string;
  space_id: string | null;
  created_at: string;
}) {
  return {
    id: row.id,
    title: row.title,
    sourceType: row.source_type,
    status: row.status,
    spaceId: row.space_id,
    createdAt: row.created_at,
  };
}

/** GET /api/rag/documents — the caller's documents, newest first. */
export async function GET(request: Request) {
  // Audit 2026-12-31 M5: authed GET had no rate limiter (DB
  // hammering by a signed-in caller). 30/min matches other status
  // reads and runs before auth so the IP bucket absorbs floods.
  const limited = await enforceRateLimit(request, "rag-documents-list", 30, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return ragError(401, "Sign in to use your documents.");
  }

  const { data, error } = await caller.client
    .from("rag_documents")
    .select("id, title, source_type, status, space_id, created_at")
    .eq("user_id", caller.userId)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("RAG documents list failed:", error);
    return ragError(500, "Could not load your documents.");
  }

  return NextResponse.json({
    documents: (data ?? []).map(documentShape),
  });
}

/** POST /api/rag/documents — upload + ingest a .txt / .md document. */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, "rag-upload", 5, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return ragError(401, "Sign in to use your documents.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return ragError(400, "Send a file as multipart form data.");
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return ragError(400, "Attach a .txt or .md file.");
  }
  const name = file.name.trim();
  const lowerName = name.toLowerCase();
  const extension = ALLOWED_RAG_EXTENSIONS.find((ext) =>
    lowerName.endsWith(ext)
  );
  if (!extension || !name) {
    return ragError(
      400,
      "Only .txt and .md documents can be used for chat yet — PDF support is coming later."
    );
  }
  if (file.size > MAX_RAG_FILE_BYTES) {
    return ragError(400, `Documents must be ${RAG_MAX_FILE_MB} MB or smaller.`);
  }

  const spaceIdRaw = form.get("spaceId");
  const spaceId =
    typeof spaceIdRaw === "string" && spaceIdRaw.trim()
      ? spaceIdRaw.trim()
      : null;
  if (spaceId) {
    // Verify the Space is the caller's (RLS read — a foreign id
    // returns no row, never another user's space). The DB policy
    // (migration 0034) enforces the same rule on insert; this check
    // stays so a foreign space fails fast with a 400 before the
    // file is uploaded.
    const { data: space, error: spaceError } = await caller.client
      .from("spaces")
      .select("id")
      .eq("user_id", caller.userId)
      .eq("id", spaceId)
      .maybeSingle();
    if (spaceError || !space) {
      return ragError(400, "That Space does not exist.");
    }
  }

  const { data: existing, error: countError } = await caller.client
    .from("rag_documents")
    .select("id")
    .eq("user_id", caller.userId);
  if (countError) {
    console.error("RAG documents cap check failed:", countError);
    return ragError(500, "Could not upload the document. Try again.");
  }
  if ((existing?.length ?? 0) >= MAX_RAG_DOCUMENTS_PER_USER) {
    return ragError(
      400,
      `You can have ${MAX_RAG_DOCUMENTS_PER_USER} documents. Delete one first.`
    );
  }

  let text: string;
  try {
    text = await file.text();
  } catch {
    return ragError(400, "Could not read the file as text.");
  }
  if (!text.trim()) {
    return ragError(400, "The document has no readable text.");
  }

  const safeName = name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80);
  const filePath = `${caller.userId}/rag/${randomUUID()}-${safeName || "document"}`;

  const { error: uploadError } = await caller.client.storage
    .from("user-files")
    .upload(filePath, file, { contentType: "text/plain", upsert: false });
  if (uploadError) {
    console.error("RAG document storage upload failed:", uploadError);
    return ragError(500, "Could not store the document. Try again.");
  }

  const { data: document, error: insertError } = await caller.client
    .from("rag_documents")
    .insert({
      user_id: caller.userId,
      space_id: spaceId,
      title: name,
      source_type: "upload",
      file_path: filePath,
      status: "processing",
    })
    .select("id, title, source_type, status, space_id, created_at")
    .single();

  if (insertError || !document) {
    console.error("RAG document insert failed:", insertError);
    await caller.client.storage.from("user-files").remove([filePath]);
    return ragError(500, "Could not save the document. Try again.");
  }

  const documentId = document.id as string;
  // Track which ingest stage failed so the user-facing message names
  // the real failure: a chunk/insert failure used to be mislabelled
  // as an embedding failure by the single catch below.
  let ingestStage: "chunking" | "embedding" | "saving" = "chunking";
  try {
    const chunks = chunkText(text);
    if (chunks.length === 0) {
      throw new Error("The document produced no chunks.");
    }
    ingestStage = "embedding";
    const vectors = await embedTexts(
      process.env.GEMINI_API_KEY,
      chunks.map((chunk) => chunk.content)
    );
    ingestStage = "saving";
    const { error: chunksError } = await caller.client
      .from("rag_chunks")
      .insert(
        chunks.map((chunk, i) => ({
          document_id: documentId,
          user_id: caller.userId,
          chunk_index: chunk.index,
          content: chunk.content,
          embedding: vectors[i],
        }))
      );
    if (chunksError) throw chunksError;
  } catch (ingestError) {
    console.error(
      `RAG document ${documentId} ingestion failed at ${ingestStage}:`,
      ingestError
    );
    await caller.client
      .from("rag_chunks")
      .delete()
      .eq("document_id", documentId);
    await caller.client
      .from("rag_documents")
      .update({ status: "failed" })
      .eq("id", documentId);
    const errorMessage =
      ingestStage === "embedding"
        ? "The document was saved but could not be prepared for chat (embedding failed). Try again or delete it."
        : ingestStage === "saving"
          ? "The document was saved but its contents could not be stored for chat. Try again or delete it."
          : "The document was saved but could not be prepared for chat (it produced no readable sections). Try again or delete it.";
    return NextResponse.json(
      {
        document: {
          ...documentShape(
            document as {
              id: string;
              title: string;
              source_type: string;
              status: string;
              space_id: string | null;
              created_at: string;
            }
          ),
          status: "failed",
        },
        error: errorMessage,
      },
      { status: 201 }
    );
  }

  await caller.client
    .from("rag_documents")
    .update({ status: "ready" })
    .eq("id", documentId);

  return NextResponse.json(
    {
      document: {
        ...documentShape(
          document as {
            id: string;
            title: string;
            source_type: string;
            status: string;
            space_id: string | null;
            created_at: string;
          }
        ),
        status: "ready",
      },
    },
    { status: 201 }
  );
}
