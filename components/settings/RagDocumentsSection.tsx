"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Trash2, Upload } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import { fetchSpaces, type Space } from "@/lib/chat/spaces-api";
import { EmptyStateArt } from "@/components/settings/SettingsArt";
import { Button } from "@/components/ui/button";
import {
  RAG_ALLOWED_EXTENSIONS,
  RAG_MAX_DOCUMENTS_PER_USER,
  RAG_MAX_FILE_MB,
} from "@/lib/ui-limits";

interface RagDocument {
  id: string;
  title: string;
  sourceType: string;
  status: string;
  spaceId: string | null;
  createdAt: string;
}

/**
 * RAG documents settings card (Wave 2).
 *
 * Upload a .txt / .md document (max 1 MB, max 10 documents) so chat
 * can answer from it, list the documents with their ingestion status,
 * delete them. Uploads go through /api/rag/documents (multipart) with
 * the session's Bearer token, same shape as the tasks section.
 *
 * Honest limits, stated in the UI: .txt/.md only (no PDF yet), and a
 * document is usable for chat only once its status is `ready`. A
 * `failed` document stays listed so the user can delete it and retry.
 * Space assignment (Wave 2 Spaces): the upload picker chooses a
 * Space or "My documents" (unscoped). Chats inside a Space use
 * that Space's documents plus the unscoped ones.
 */
export default function RagDocumentsSection() {
  const { user, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(true);
  const [documents, setDocuments] = useState<RagDocument[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  // "" = My documents (unscoped); otherwise the Space the upload
  // belongs to.
  const [uploadSpaceId, setUploadSpaceId] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadDocuments = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/rag/documents", { headers });
      const data = (await response.json()) as {
        documents?: RagDocument[];
        error?: string;
      };
      if (!response.ok) {
        setStatus(data.error ?? "Could not load your documents.");
        return;
      }
      setDocuments(data.documents ?? []);
    } catch {
      setStatus("Could not load your documents.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void (async () => {
      await loadDocuments();
      try {
        const loaded = await fetchSpaces();
        setSpaces(loaded.spaces);
      } catch {
        // Non-fatal: uploads stay unscoped.
      }
    })();
  }, [user, loadDocuments]);

  const uploadFile = async (file: File) => {
    setBusy(true);
    setStatus("");
    try {
      const headers = await getAuthHeaders();
      const form = new FormData();
      form.append("file", file);
      if (uploadSpaceId) form.append("spaceId", uploadSpaceId);
      const response = await fetch("/api/rag/documents", {
        method: "POST",
        headers,
        body: form,
      });
      const data = (await response.json()) as {
        document?: RagDocument;
        error?: string;
      };
      if (!response.ok || !data.document) {
        setStatus(data.error ?? "Could not upload the document.");
        return;
      }
      if (data.document.status === "failed") {
        setStatus(
          data.error ??
            "The document was saved but could not be prepared for chat."
        );
      }
      setDocuments((prev) => [data.document as RagDocument, ...prev]);
    } catch {
      setStatus("Could not upload the document.");
    } finally {
      setBusy(false);
    }
  };

  const deleteDocument = async (document: RagDocument) => {
    setBusy(true);
    setStatus("");
    try {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/rag/documents/${document.id}`, {
        method: "DELETE",
        headers,
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setStatus(data.error ?? "Could not delete the document.");
        return;
      }
      setDocuments((prev) => prev.filter((d) => d.id !== document.id));
    } catch {
      setStatus("Could not delete the document.");
    } finally {
      setBusy(false);
    }
  };

  if (authLoading) {
    return (
      <p role="status" className="text-sm leading-6 text-zinc-400">
        Loading your documents…
      </p>
    );
  }

  if (!user) {
    return (
      <p className="text-sm leading-6 text-zinc-400">
        Sign in to use documents with chat.
      </p>
    );
  }

  if (loading) {
    return (
      <p role="status" className="text-sm leading-6 text-zinc-400">
        Loading your documents…
      </p>
    );
  }

  const statusLabel = (docStatus: string) =>
    docStatus === "ready"
      ? "Ready for chat"
      : docStatus === "failed"
        ? "Failed — delete and retry"
        : docStatus === "processing"
          ? "Preparing…"
          : docStatus;

  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-zinc-400">
        Upload documents chat can answer from — notes, guides, reference
        material. Chats use your documents automatically; chats inside a
        Space use that Space&apos;s documents. {RAG_ALLOWED_EXTENSIONS.join(" and ")}{" "}
        only for now (no PDF yet), {RAG_MAX_FILE_MB} MB per file, max{" "}
        {RAG_MAX_DOCUMENTS_PER_USER} documents.
      </p>

      <input
        ref={fileInputRef}
        type="file"
        accept={`${RAG_ALLOWED_EXTENSIONS.join(",")},text/plain,text/markdown`}
        className="hidden"
        aria-label="Choose a document to upload"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void uploadFile(file);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="rag-upload-space">
          Put this document in a Space, or keep it in My documents
        </label>
        <select
          id="rag-upload-space"
          value={uploadSpaceId}
          disabled={busy}
          onChange={(event) => setUploadSpaceId(event.target.value)}
          className="h-10 rounded-lg border border-line bg-chat-canvas px-3 text-xs font-medium text-zinc-200 outline-none transition hover:border-gold/40 focus:border-gold/40 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <option value="">My documents</option>
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>
              {space.name}
            </option>
          ))}
        </select>
        <Button variant="outline"
          type="button"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
         
        >
          <Upload className="h-4 w-4" />
          Upload a document
        </Button>
      </div>

      {documents.length === 0 ? (
        <>
          <EmptyStateArt kind="documents" />
          <p className="text-sm text-zinc-400">No documents yet. Upload one above, then ask ANVIX about it in chat.</p>
        </>
      ) : (
        <ul>
          {documents.map((document) => (
            <li
              key={document.id}
              className="flex items-start justify-between gap-3 border-b border-line-soft px-1 py-3 last:border-b-0"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-zinc-100">
                  <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
                  <span className="truncate">{document.title}</span>
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  {statusLabel(document.status)}
                  {document.spaceId &&
                    ` · ${
                      spaces.find((space) => space.id === document.spaceId)
                        ?.name ?? "Space"
                    }`}
                  {!document.spaceId && " · My documents"}
                  {" · "}
                  {new Date(document.createdAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </p>
              </div>
              <Button variant="destructive" size="icon"
                type="button"
                disabled={busy}
                onClick={() => void deleteDocument(document)}
                aria-label={`Delete ${document.title}`}
                className="shrink-0"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {status && <p className="text-xs text-zinc-400">{status}</p>}
    </div>
  );
}
