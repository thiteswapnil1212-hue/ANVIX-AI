"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Trash2, Upload } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import { fetchSpaces, type Space } from "@/lib/chat/spaces-api";
import { EmptyStateArt } from "@/components/settings/SettingsArt";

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
      <p className="text-sm leading-6 text-zinc-400">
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
      <p className="text-sm leading-6 text-zinc-400">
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
        Space use that Space&apos;s documents. .txt and .md only for now
        (no PDF yet), 1 MB per file, max 10 documents.
      </p>

      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,text/plain,text/markdown"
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
          className="h-10 rounded-lg border border-white/[0.1] bg-[#0D0D0D] px-3 text-xs font-medium text-zinc-200 outline-none transition hover:border-[#D4AF37]/40 focus:border-[#D4AF37]/40 disabled:opacity-50"
        >
          <option value="">My documents</option>
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>
              {space.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/[0.1] px-4 text-xs font-medium text-zinc-200 transition hover:border-[#D4AF37]/40 hover:text-white disabled:opacity-50"
        >
          <Upload className="h-4 w-4" />
          Upload a document
        </button>
      </div>

      {documents.length === 0 ? (
        <>
          <EmptyStateArt kind="documents" />
          <p className="text-sm text-zinc-500">No documents yet.</p>
        </>
      ) : (
        <ul className="space-y-3">
          {documents.map((document) => (
            <li
              key={document.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#0D0D0D] p-4"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-zinc-100">
                  <FileText className="h-4 w-4 shrink-0 text-zinc-500" />
                  <span className="truncate">{document.title}</span>
                </p>
                <p className="mt-1 text-xs text-zinc-500">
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
              <button
                type="button"
                disabled={busy}
                onClick={() => void deleteDocument(document)}
                aria-label={`Delete ${document.title}`}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-500/30 text-red-300 transition hover:border-red-500/50 hover:text-red-200 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {status && <p className="text-xs text-zinc-500">{status}</p>}
    </div>
  );
}
