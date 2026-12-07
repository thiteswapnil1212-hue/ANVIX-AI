"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import AppShell from "@/components/layout/AppShell";
import AuthGate from "@/components/auth/AuthGate";
import AssistantAvatar from "@/components/assistants/AssistantAvatar";
import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import {
  STARTER_ASSISTANTS,
  storeAssistantSelection,
  type AssistantRecord,
  type StarterAssistant,
  type StoredAssistantSelection,
} from "@/lib/assistants";
import { normalizeAssistantName } from "@/lib/generated-assistants";
import {
  createAssistant,
  deleteAssistant,
  dismissGeneratedAssistant,
  fetchAssistants,
  fetchDismissedGeneratedAssistants,
  fetchPublicAssistantByShareToken,
  undismissGeneratedAssistant,
  updateAssistant,
  type DismissedGeneratedAssistant,
} from "@/lib/supabase/assistants-memory";

/**
 * /assistants — custom assistants ("skills" pattern, report §8).
 *
 * A named assistant = saved instructions + a tool set, reusable
 * across chats. NOT Custom GPTs / Gems (both deleted Dec 2026).
 * Signed-in users save their own and can try the starters inline
 * in chat. A public assistant has a share link; opening it offers a
 * one-tap copy into your own account.
 *
 * Reference files: the table reserves file_ids, but no stored-file
 * plumbing exists in this base — the form says so plainly instead of
 * pretending files attach.
 */

export type { StoredAssistantSelection } from "@/lib/assistants";

type EditorState = {
  id: string | null;
  name: string;
  description: string;
  instructions: string;
  mode: "" | "fast" | "smart" | "deep";
  isPublic: boolean;
};

const emptyEditor: EditorState = {
  id: null,
  name: "",
  description: "",
  instructions: "",
  mode: "",
  isPublic: false,
};

/**
 * Pictorial (P6): gold-on-black orbit art for the hero — the three
 * assistant tiles (the two starters + plain chat) on orbit rings
 * echoing the ANVIX mark. Decorative only; copy and layout unchanged.
 *
 * P2-27: the art used to be `lg`-only, so the mobile hero stayed
 * text-only. The compact variant renders in-flow below the copy on
 * small screens (smaller art + avatars, centred); the full-size
 * absolute variant still serves `lg` and up.
 */
function AssistantsHeroArt({ compact = false }: { compact?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={
        compact
          ? "pointer-events-none relative mx-auto mt-6 block h-28 w-40 lg:hidden"
          : "pointer-events-none absolute right-8 top-1/2 hidden -translate-y-1/2 lg:block"
      }
    >
      <div
        className={`relative ${compact ? "h-28 w-40" : "h-44 w-60"}`}
      >
        <svg
          viewBox="0 0 240 176"
          className="absolute inset-0 h-full w-full"
        >
          <circle
            cx="120"
            cy="88"
            r="82"
            fill="none"
            stroke="#D4AF37"
            strokeOpacity="0.18"
            strokeDasharray="2 6"
          />
          <ellipse
            cx="120"
            cy="88"
            rx="82"
            ry="34"
            fill="none"
            stroke="#D4AF37"
            strokeOpacity="0.25"
            transform="rotate(-18 120 88)"
          />
          <circle cx="206" cy="34" r="3" fill="#D4AF37" fillOpacity="0.6" />
          <circle cx="30" cy="140" r="2" fill="#FFFFFF" fillOpacity="0.3" />
        </svg>
        <div className="absolute left-3 top-2">
          <AssistantAvatar
            name="DSA Interview Coach"
            size={compact ? 32 : 44}
          />
        </div>
        <div className="absolute right-2 top-10">
          <AssistantAvatar
            name="Resume Reviewer"
            size={compact ? 32 : 44}
          />
        </div>
        <div
          className={`absolute bottom-1 ${compact ? "left-16" : "left-24"}`}
        >
          <AssistantAvatar name={null} size={compact ? 32 : 44} />
        </div>
      </div>
    </div>
  );
}

/**
 * Pictorial (P6): empty-state art for "Your assistants" — a dashed
 * gold ring around the plain-chat tile. Decorative only.
 */
function EmptyAssistantsArt() {
  return (
    <div
      aria-hidden="true"
      className="relative flex h-20 w-20 items-center justify-center"
    >
      <svg viewBox="0 0 80 80" className="absolute inset-0 h-full w-full">
        <circle
          cx="40"
          cy="40"
          r="38"
          fill="none"
          stroke="#D4AF37"
          strokeOpacity="0.25"
          strokeDasharray="2 5"
        />
        <circle cx="66" cy="14" r="2" fill="#D4AF37" fillOpacity="0.7" />
        <circle cx="12" cy="58" r="2" fill="#FFFFFF" fillOpacity="0.3" />
      </svg>
      <AssistantAvatar name={null} size={44} />
    </div>
  );
}

function AssistantsPageContent() {
  const { configured, user, loading } = useAuth();
  const searchParams = useSearchParams();
  const shareToken = searchParams.get("share") ?? "";

  const [assistants, setAssistants] = useState<AssistantRecord[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [editor, setEditor] = useState<EditorState>(emptyEditor);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorStatus, setEditorStatus] = useState("");
  const [shared, setShared] = useState<AssistantRecord | null>(null);
  const [sharedStatus, setSharedStatus] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  // A6 item 40: dismissed generated suggestions, with an
  // "Allow again" un-dismiss. Null = unavailable (table not
  // applied live yet); the section renders only when there is
  // something to allow again.
  const [dismissed, setDismissed] = useState<
    DismissedGeneratedAssistant[] | null
  >(null);
  const [dismissedStatus, setDismissedStatus] = useState("");

  const load = useCallback(async () => {
    if (!user) return;
    const rows = await fetchAssistants(user.id);
    if (rows === null) {
      setLoadError(
        "Could not load your assistants. If the new database tables have not been applied yet, saving is unavailable."
      );
      setAssistants([]);
      return;
    }
    setLoadError("");
    setAssistants(rows);
  }, [user]);

  // Load once per account (the effect inlines the fetch instead of
  // calling `load` — calling a state-setting callback from an effect
  // trips the set-state-in-effect lint rule).
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const rows = await fetchAssistants(user.id);
      if (cancelled) return;
      if (rows === null) {
        setLoadError(
          "Could not load your assistants. If the new database tables have not been applied yet, saving is unavailable."
        );
        setAssistants([]);
        return;
      }
      setLoadError("");
      setAssistants(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const loadDismissed = useCallback(async () => {
    if (!user) return;
    setDismissed(await fetchDismissedGeneratedAssistants(user.id));
  }, [user]);

  // Load once per account (same inlined-fetch shape as the
  // assistants effect above — calling a state-setting callback
  // from an effect trips the set-state-in-effect lint rule).
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const rows = await fetchDismissedGeneratedAssistants(user.id);
      if (!cancelled) setDismissed(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    if (!shareToken) return;
    let cancelled = false;
    void (async () => {
      const found = await fetchPublicAssistantByShareToken(shareToken);
      if (!cancelled) setShared(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [shareToken]);

  const pickForChat = (selection: StoredAssistantSelection) => {
    storeAssistantSelection(selection);
  };

  const saveEditor = async () => {
    if (!user) return;
    setEditorStatus("Saving…");
    const payload = {
      name: editor.name,
      description: editor.description,
      instructions: editor.instructions,
      fileIds: [],
      toolsEnabled: ["web"],
      mode: editor.mode === "" ? null : editor.mode,
      isPublic: editor.isPublic,
    };
    const saved = editor.id
      ? await updateAssistant(user.id, editor.id, payload)
      : await createAssistant(user.id, payload);
    if (!saved) {
      setEditorStatus(
        "Could not save. Check the name/instructions and try again."
      );
      return;
    }
    // A6 item 39: renaming a generated assistant frees its old
    // name for re-proposal — the model would suggest the same
    // topic again under the old name while the renamed twin still
    // exists. Record the pre-rename name as blocked under the
    // same stable id, so the dismissal survives the rename;
    // deleting later records the new name under the same id, and
    // un-dismissing by id clears both. User-created rows are
    // never blocked — only generated ones are re-proposed.
    if (editor.id) {
      const previous = assistants?.find(
        (assistant) => assistant.id === editor.id
      );
      if (
        previous?.origin === "generated" &&
        normalizeAssistantName(previous.name) !==
          normalizeAssistantName(saved.name)
      ) {
        await dismissGeneratedAssistant(
          user.id,
          previous.name,
          previous.id
        );
        await loadDismissed();
      }
    }
    setEditorStatus("Saved.");
    setEditorOpen(false);
    setEditor(emptyEditor);
    await load();
  };

  const removeAssistant = async (id: string) => {
    if (!user) return;
    // The row is gone after the delete + reload, so read its origin
    // and name from local state FIRST. A generated assistant (0024)
    // is recorded as dismissed, so the once-a-day inference call
    // never re-proposes the same name. User-created rows are never
    // dismissed — deleting one is just deleting it.
    const target = assistants?.find((assistant) => assistant.id === id);
    const ok = await deleteAssistant(user.id, id);
    if (ok) {
      if (target?.origin === "generated") {
        // A6 item 39: dismiss by the stable id as well as the
        // name at delete time — the id is what links this row to
        // a pre-rename name blocked earlier, so un-dismissing by
        // id clears both.
        await dismissGeneratedAssistant(user.id, target.name, target.id);
        await loadDismissed();
      }
      await load();
    }
  };

  // A6 item 40: undo a dismissal — the suggestion may be
  // proposed again by the next inference run.
  const allowDismissedAgain = async (
    dismissal: DismissedGeneratedAssistant
  ) => {
    if (!user) return;
    setDismissedStatus("Allowing again…");
    const ok = await undismissGeneratedAssistant(user.id, {
      assistantId: dismissal.assistantId,
      name: dismissal.name,
    });
    if (ok) {
      setDismissedStatus(`“${dismissal.name}” can be suggested again.`);
      await loadDismissed();
    } else {
      setDismissedStatus(
        "Could not allow that suggestion again. Try again."
      );
    }
  };

  const saveStarter = async (starter: StarterAssistant) => {
    if (!user) return;
    const saved = await createAssistant(user.id, {
      name: starter.name,
      description: starter.description,
      instructions: starter.instructions,
      fileIds: [],
      toolsEnabled: starter.toolsEnabled,
      mode: starter.mode,
      isPublic: false,
    });
    if (saved) await load();
  };

  const copyShared = async () => {
    if (!user || !shared) return;
    setSharedStatus("Copying…");
    try {
      const response = await fetch("/api/assistants/copy", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await getAuthHeaders()),
        },
        body: JSON.stringify({ shareToken: shared.shareToken }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        setSharedStatus(data?.error ?? "Could not copy that assistant.");
        return;
      }
      setSharedStatus("Copied to your assistants.");
      await load();
    } catch {
      setSharedStatus("Could not copy that assistant. Please try again.");
    }
  };

  const shareLink = (assistant: AssistantRecord) =>
    `${typeof window !== "undefined" ? window.location.origin : ""}/assistants?share=${assistant.shareToken}`;

  const copyShareLink = async (assistant: AssistantRecord) => {
    try {
      await navigator.clipboard.writeText(shareLink(assistant));
      setCopyStatus(`Share link copied for “${assistant.name}”.`);
    } catch {
      setCopyStatus("Could not copy — copy the link from the address bar.");
    }
  };

  return (
    <AppShell
      title="Assistants"
      description="Reusable AI assistants with their own instructions — the skills pattern."
    >
      <div className="mx-auto w-full max-w-6xl space-y-8 pb-10">
        <section className="relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-[#111113]">
          <div className="relative p-5 sm:p-8 lg:p-9">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#D4AF37]">
              ANVIX / Assistants
            </p>
            <h2 className="mt-3 text-3xl font-semibold tracking-[-0.04em] text-white sm:text-4xl">
              Assistants that remember their job.
            </h2>
            <p className="mt-3 max-w-xl text-sm leading-6 text-zinc-400">
              A custom assistant is a name, instructions and a tool set —
              reusable across chats. Pick one in chat and it answers in
              that role. Public assistants can be shared with a link;
              anyone opening it can copy it into their own account.
            </p>
            <AssistantsHeroArt compact />
          </div>
          <AssistantsHeroArt />
        </section>

        {/* SHARED ASSISTANT PREVIEW */}
        {shareToken && (
          <section className="rounded-2xl border border-[#D4AF37]/25 bg-[#D4AF37]/[0.05] p-5">
            {shared === null ? (
              <p className="text-sm text-zinc-400">
                Loading the shared assistant…
              </p>
            ) : (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-white">
                  Shared assistant: {shared.name}
                </h3>
                <p className="text-sm leading-6 text-zinc-400">
                  {shared.description || "No description."}
                </p>
                <button
                  type="button"
                  onClick={() => void copyShared()}
                  className="inline-flex h-10 items-center rounded-lg bg-[#D4AF37] px-4 text-xs font-semibold text-black transition hover:bg-[#E2C259]"
                >
                  Copy to my assistants
                </button>
                {sharedStatus && (
                  <p className="text-xs text-zinc-500">{sharedStatus}</p>
                )}
              </div>
            )}
          </section>
        )}

        {/* STARTERS */}
        <section>
          <h2 className="text-xl font-semibold tracking-tight text-white">
            Starters
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Try one now in chat — or save a copy to your account and
            edit it.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {STARTER_ASSISTANTS.map((starter) => (
              <div
                key={starter.name}
                className="rounded-2xl border border-white/[0.07] bg-[#111113] p-5"
              >
                <div className="flex items-start gap-3">
                  <AssistantAvatar name={starter.name} size={36} />
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-zinc-100">
                      {starter.name}
                    </h3>
                    <p className="mt-1.5 text-xs leading-5 text-zinc-500">
                      {starter.description}
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    href="/chat"
                    onClick={() =>
                      pickForChat({
                        id: null,
                        name: starter.name,
                        instructions: starter.instructions,
                        mode: starter.mode,
                      })
                    }
                    className="inline-flex h-9 items-center rounded-lg bg-[#D4AF37] px-3.5 text-xs font-semibold text-black transition hover:bg-[#E2C259]"
                  >
                    Use in chat
                  </Link>
                  {user && (
                    <button
                      type="button"
                      onClick={() => void saveStarter(starter)}
                      className="inline-flex h-9 items-center rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-zinc-300 transition hover:border-white/[0.2] hover:text-white"
                    >
                      Save a copy
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* YOUR ASSISTANTS */}
        <section>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-white">
                Your assistants
              </h2>
              <p className="mt-1 text-sm text-zinc-500">
                Saved to your account. Pick one in chat from the assistant
                menu.
              </p>
            </div>
            {user && (
              <button
                type="button"
                onClick={() => {
                  setEditor(emptyEditor);
                  setEditorStatus("");
                  setEditorOpen(true);
                }}
                className="inline-flex h-10 items-center rounded-lg bg-[#D4AF37] px-4 text-xs font-semibold text-black transition hover:bg-[#E2C259]"
              >
                New assistant
              </button>
            )}
          </div>

          {/* F-P2-3: `assistants` is null while the fetch is in flight,
              and the old code fell through to the list branch then —
              an empty grid, i.e. a blank area under "Your assistants"
              with no message at all. The empty state below only
              renders once the load has settled empty. (AuthGate
              guarantees `user` is non-null here, so a null list
              always means "still loading", never "signed out".) */}
          {loading || assistants === null ? (
            <p className="mt-4 text-sm text-zinc-400">
              {loading ? "Checking your account…" : "Loading your assistants…"}
            </p>
          ) : !configured ? (
            <p className="mt-4 rounded-2xl border border-white/[0.07] bg-[#111113] p-5 text-sm leading-6 text-zinc-400">
              Accounts are not connected on this deployment yet — the
              Supabase environment variables are missing.
            </p>
          ) : loadError ? (
            <p className="mt-4 rounded-2xl border border-white/[0.07] bg-[#111113] p-5 text-sm leading-6 text-zinc-400">
              {loadError}
            </p>
          ) : assistants && assistants.length === 0 ? (
            <div className="mt-4 flex flex-col items-center rounded-2xl border border-white/[0.07] bg-[#111113] p-8 text-center">
              <EmptyAssistantsArt />
              <p className="mt-4 text-sm leading-6 text-zinc-400">
                You have no assistants yet. Create one, or save a copy
                of a starter.
              </p>
            </div>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {(assistants ?? []).map((assistant) => (
                <div
                  key={assistant.id}
                  className="rounded-2xl border border-white/[0.07] bg-[#111113] p-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <AssistantAvatar name={assistant.name} size={36} />
                      <h3 className="text-sm font-semibold text-zinc-100">
                        {assistant.name}
                      </h3>
                    </div>
                    <span className="shrink-0 rounded-full border border-white/[0.07] px-2 py-1 text-[9px] text-zinc-500">
                      {assistant.isPublic ? "Public" : "Private"}
                      {assistant.mode ? ` · ${assistant.mode}` : ""}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-zinc-500">
                    {assistant.description || "No description."}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Link
                      href="/chat"
                      onClick={() =>
                        pickForChat({
                          id: assistant.id,
                          name: assistant.name,
                          instructions: assistant.instructions,
                          mode: assistant.mode,
                        })
                      }
                      className="inline-flex h-9 items-center rounded-lg bg-[#D4AF37] px-3.5 text-xs font-semibold text-black transition hover:bg-[#E2C259]"
                    >
                      Use in chat
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setEditor({
                          id: assistant.id,
                          name: assistant.name,
                          description: assistant.description,
                          instructions: assistant.instructions,
                          mode: assistant.mode ?? "",
                          isPublic: assistant.isPublic,
                        });
                        setEditorStatus("");
                        setEditorOpen(true);
                      }}
                      className="inline-flex h-9 items-center rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-zinc-300 transition hover:border-white/[0.2] hover:text-white"
                    >
                      Edit
                    </button>
                    {assistant.isPublic && (
                      <button
                        type="button"
                        onClick={() => void copyShareLink(assistant)}
                        className="inline-flex h-9 items-center rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-zinc-300 transition hover:border-white/[0.2] hover:text-white"
                      >
                        Copy share link
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void removeAssistant(assistant.id)}
                      className="inline-flex h-9 items-center rounded-lg border border-red-500/20 px-3.5 text-xs font-medium text-red-400 transition hover:border-red-500/40"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {copyStatus && (
            <p className="mt-3 text-xs text-zinc-500">{copyStatus}</p>
          )}
        </section>

        {/* DISMISSED SUGGESTIONS — A6 item 40: the un-dismiss
            affordance. Only renders when there is a dismissal to
            undo; a dismissal expires after 90 days on its own, so
            expired rows never appear here. The chat picker's
            "For you" section shows live suggestions only and has
            no room for this list — this page is where suggestions
            are deleted, so it is where they are allowed again. */}
        {dismissed !== null && dismissed.length > 0 && (
          <section>
            <h2 className="text-xl font-semibold tracking-tight text-white">
              Dismissed suggestions
            </h2>
            <p className="mt-1 text-sm text-zinc-500">
              Generated assistants you deleted or renamed away. They
              won’t be suggested again for 90 days — allow one again
              to let it come back.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {dismissed.map((row) => (
                <div
                  key={`${row.assistantId ?? ""}:${row.name}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#111113] p-5"
                >
                  <h3 className="min-w-0 truncate text-sm font-semibold text-zinc-100">
                    {row.name}
                  </h3>
                  <button
                    type="button"
                    onClick={() => void allowDismissedAgain(row)}
                    className="inline-flex h-9 shrink-0 items-center rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-zinc-300 transition hover:border-white/[0.2] hover:text-white"
                  >
                    Allow again
                  </button>
                </div>
              ))}
            </div>
            {dismissedStatus && (
              <p className="mt-3 text-xs text-zinc-500">{dismissedStatus}</p>
            )}
          </section>
        )}

        {/* EDITOR */}
        {editorOpen && user && (
          <section className="rounded-2xl border border-white/[0.07] bg-[#111113] p-5">
            <h2 className="text-lg font-semibold text-white">
              {editor.id ? "Edit assistant" : "New assistant"}
            </h2>
            <div className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="assistant-name"
                  className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500"
                >
                  Name
                </label>
                <input
                  id="assistant-name"
                  value={editor.name}
                  onChange={(event) =>
                    setEditor({ ...editor, name: event.target.value })
                  }
                  placeholder="e.g. DSA Interview Coach"
                  maxLength={80}
                  className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#0D0D0D] px-3 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-[#D4AF37]/40"
                />
              </div>
              <div>
                <label
                  htmlFor="assistant-description"
                  className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500"
                >
                  Description
                </label>
                <input
                  id="assistant-description"
                  value={editor.description}
                  onChange={(event) =>
                    setEditor({ ...editor, description: event.target.value })
                  }
                  placeholder="What is this assistant for?"
                  maxLength={500}
                  className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#0D0D0D] px-3 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-[#D4AF37]/40"
                />
              </div>
              <div>
                <label
                  htmlFor="assistant-instructions"
                  className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500"
                >
                  Instructions — how this assistant behaves
                </label>
                <textarea
                  id="assistant-instructions"
                  value={editor.instructions}
                  onChange={(event) =>
                    setEditor({ ...editor, instructions: event.target.value })
                  }
                  placeholder="You are a … Ask one question at a time …"
                  rows={8}
                  maxLength={8000}
                  className="mt-2 w-full rounded-lg border border-white/[0.08] bg-[#0D0D0D] px-3 py-2 text-sm leading-6 text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-[#D4AF37]/40"
                />
                <p className="mt-1 text-[11px] text-zinc-600">
                  {editor.instructions.length}/8000 characters. Long
                  instructions are added to every chat with this assistant,
                  so keep them tight.
                </p>
              </div>
              <div className="flex flex-wrap gap-4">
                <div>
                  <label
                    htmlFor="assistant-mode"
                    className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500"
                  >
                    Preferred mode
                  </label>
                  <select
                    id="assistant-mode"
                    value={editor.mode}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        mode: event.target.value as EditorState["mode"],
                      })
                    }
                    className="mt-2 h-10 rounded-lg border border-white/[0.08] bg-[#0D0D0D] px-3 text-sm text-zinc-100 outline-none focus:border-[#D4AF37]/40"
                  >
                    <option value="">Chat&apos;s own mode</option>
                    <option value="fast">Fast</option>
                    <option value="smart">Smart</option>
                    <option value="deep">Deep</option>
                  </select>
                </div>
                <label className="flex items-end gap-2 pb-2 text-sm text-zinc-300">
                  <input
                    type="checkbox"
                    checked={editor.isPublic}
                    onChange={(event) =>
                      setEditor({ ...editor, isPublic: event.target.checked })
                    }
                    className="h-4 w-4 accent-[#D4AF37]"
                  />
                  Public — anyone with the link can read and copy it
                </label>
              </div>
              <p className="text-[11px] leading-5 text-zinc-600">
                Tools: web search only, for now. Reference files are not
                supported yet — the assistant&apos;s instructions are what
                shapes its answers.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void saveEditor()}
                  className="inline-flex h-10 items-center rounded-lg bg-[#D4AF37] px-4 text-xs font-semibold text-black transition hover:bg-[#E2C259]"
                >
                  Save assistant
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditorOpen(false);
                    setEditor(emptyEditor);
                  }}
                  className="inline-flex h-10 items-center rounded-lg border border-white/[0.1] px-4 text-xs font-medium text-zinc-300 transition hover:border-white/[0.2] hover:text-white"
                >
                  Cancel
                </button>
              </div>
              {editorStatus && (
                <p className="text-xs text-zinc-500">{editorStatus}</p>
              )}
            </div>
          </section>
        )}

        <p className="text-xs leading-5 text-zinc-600">
          Assistants are stored per account and only you can edit yours.
          Public assistants are readable by anyone with the link — never
          put secrets in instructions.
        </p>
      </div>
    </AppShell>
  );
}

// useSearchParams() needs a Suspense boundary or the build's static
// prerender fails — the share-token preview is the only part that
// reads the query string.
export default function AssistantsPage() {
  return (
    <AuthGate>
      <Suspense
        fallback={
          <AppShell
            title="Assistants"
            description="Reusable AI assistants with their own instructions — the skills pattern."
          >
            <p className="mx-auto w-full max-w-6xl pb-10 text-sm text-zinc-400">
              Loading assistants…
            </p>
          </AppShell>
        }
      >
        <AssistantsPageContent />
      </Suspense>
    </AuthGate>
  );
}
