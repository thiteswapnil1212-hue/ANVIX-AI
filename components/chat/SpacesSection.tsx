"use client";

import { useEffect, useRef, useState } from "react";
import { FolderKanban, MoreHorizontal, Plus } from "lucide-react";
import type { Space } from "@/lib/chat/spaces-api";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/text-input";
import { handleMenuKeyDown } from "@/hooks/useMenuKeyboard";

/**
 * Spaces section for the chat sidebar (Wave 2).
 *
 * A Space groups chats + shared instructions + documents. Folders
 * label chats; Spaces give chats shared context — the distinction is
 * kept to one short line under the header so it reads as a label,
 * not a pasted tooltip.
 *
 * Rows: click filters the thread list to that Space ("All chats"
 * clears it). ⋯ menu per Space: Rename, Instructions (the text
 * injected into every chat in the Space), "Move current chat here",
 * Delete (two-tap confirm; chats survive, ungrouped). "+ New space"
 * opens an inline form (name + optional instructions).
 *
 * I-24 (closes A6 item 35 (c)): the ACTIVE Space's card also
 * lists its documents, from the `spaceDocuments` prop fed by
 * ChatLayout (one list load per sign-in, client-side filtered —
 * GET /api/rag/documents takes no space filter). Uploads and
 * deletes still live in Settings → "Chat with your documents";
 * the card only lists, never fakes: an empty list renders the
 * empty state, and a document still ingesting shows its status
 * instead of looking ready.
 *
 * State (spaces, active filter) lives in ChatLayout; this component
 * only owns its form/menu state.
 */

/**
 * I-24: one document in the active Space's list — the fields the
 * card renders. `spaceId` is the filter key ChatLayout used, not
 * rendered here.
 */
export interface SpaceDocument {
  id: string;
  title: string;
  status: string;
  spaceId: string | null;
}

interface SpacesSectionProps {
  spaces: Space[];
  activeSpaceId: string | null;
  activeConversationId: string | null;
  /** Space the open conversation belongs to (null = none). */
  activeConversationSpaceId: string | null;
  /** I-24: the active Space's documents, fed by ChatLayout. */
  spaceDocuments?: SpaceDocument[];
  onSelectSpace: (id: string | null) => void;
  onCreateSpace: (input: { name: string; instructions?: string }) => Promise<void>;
  onRenameSpace: (id: string, name: string) => Promise<void>;
  onUpdateInstructions: (id: string, instructions: string) => Promise<void>;
  onDeleteSpace: (id: string) => Promise<void>;
  onMoveCurrentChat: (spaceId: string) => Promise<void>;
  onRemoveCurrentChat: (spaceId: string) => Promise<void>;
}

type EditingMode = "rename" | "instructions" | null;

export default function SpacesSection({
  spaces,
  activeSpaceId,
  activeConversationId,
  activeConversationSpaceId,
  onSelectSpace,
  onCreateSpace,
  onRenameSpace,
  onUpdateInstructions,
  onDeleteSpace,
  onMoveCurrentChat,
  onRemoveCurrentChat,
  spaceDocuments = [],
}: SpacesSectionProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newInstructions, setNewInstructions] = useState("");
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingMode, setEditingMode] = useState<EditingMode>(null);
  const [editValue, setEditValue] = useState("");
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // UX item 4: the ⋯ buttons, so Escape can return focus to the
  // button that opened the menu (same pattern as other menus).
  const optionsButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  // UX item 4: Escape closes the Space options menu (it was the
  // one menu Escape did not close), cancels an inline edit, or
  // closes the New space form — innermost first, focus back on
  // the ⋯ button that opened it.
  useEffect(() => {
    if (!menuOpenId && !editingId && !formOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (editingId) {
        setEditingId(null);
        setEditingMode(null);
        optionsButtonRefs.current.get(editingId)?.focus();
      } else if (menuOpenId) {
        setMenuOpenId(null);
        setConfirmingDeleteId(null);
        optionsButtonRefs.current.get(menuOpenId)?.focus();
      } else if (formOpen) {
        setFormOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [menuOpenId, editingId, formOpen]);

  // A6 item 35 (c): the Space the filter is on, if any — its
  // instructions render in the card below the rows.
  const activeSpace = spaces.find((space) => space.id === activeSpaceId) ?? null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const saveNew = () =>
    run(async () => {
      await onCreateSpace({
        name: newName.trim(),
        instructions: newInstructions.trim() || undefined,
      });
      setNewName("");
      setNewInstructions("");
      setFormOpen(false);
    });

  const saveEdit = (space: Space) =>
    run(async () => {
      if (editingMode === "rename") {
        await onRenameSpace(space.id, editValue.trim());
      } else {
        await onUpdateInstructions(space.id, editValue.trim());
      }
      setEditingId(null);
      setEditingMode(null);
      setMenuOpenId(null);
    });

  return (
    <div className="mt-3">
      <div className="mb-2 flex items-center justify-between px-2">
        <p className="flex items-center gap-2 eyebrow text-zinc-400">
          <FolderKanban className="h-4 w-4 text-gold/70" />
          Spaces
        </p>
        <Button variant="ghost" size="icon-xs"
          type="button"
          disabled={busy}
          onClick={() => setFormOpen((open) => !open)}
          aria-label="New space"
          className="text-zinc-400 hover:bg-fill hover:text-white"
        >
          <Plus className="h-4 w-4" />
        </Button>
      </div>

      <p className="mb-2 px-2 text-micro leading-4 text-zinc-400">
        Shared instructions &amp; docs across chats — folders just label
        them.
      </p>

      <Button variant="ghost"
        type="button"
        onClick={() => onSelectSpace(null)}
        aria-pressed={activeSpaceId === null}
        className={`h-auto w-full justify-start gap-2 whitespace-normal rounded-lg px-2 py-2 text-left text-sm hover:bg-fill ${
          activeSpaceId === null
            ? "bg-fill font-medium text-zinc-100 hover:bg-fill hover:text-zinc-100"
            : "text-zinc-400 hover:text-zinc-400"
        }`}
      >
        <span className="flex-1 truncate">All chats</span>
      </Button>

      {spaces.map((space) => {
        const isActive = activeSpaceId === space.id;
        const isEditing = editingId === space.id;
        return (
          <div key={space.id} className="group/space relative">
            <div
              className={`h-auto w-full justify-start gap-2 whitespace-normal rounded-lg px-2 py-2 text-left text-sm hover:bg-fill ${
                isActive
                  ? "bg-fill font-medium text-zinc-100"
                  : "text-zinc-400"
              }`}
            >
              <Button variant="ghost"
                type="button"
                onClick={() => onSelectSpace(isActive ? null : space.id)}
                aria-pressed={isActive}
                className="h-auto min-w-0 flex-1 justify-start gap-2 whitespace-normal rounded-none px-0 py-0 text-left hover:bg-transparent"
              >
                <span className="min-w-0 flex-1 truncate">{space.name}</span>
                <span className="shrink-0 text-micro tabular-nums text-zinc-400">
                  {space.conversationCount}
                </span>
              </Button>
              <Button variant="ghost" size="icon-xs"
                type="button"
                ref={(node: HTMLButtonElement | null) => {
                  if (node) optionsButtonRefs.current.set(space.id, node);
                  else optionsButtonRefs.current.delete(space.id);
                }}
                disabled={busy}
                onClick={() =>
                  setMenuOpenId(menuOpenId === space.id ? null : space.id)
                }
                aria-label={`Space options for ${space.name}`}
                aria-haspopup="menu"
                aria-expanded={menuOpenId === space.id}
                className="shrink-0 text-zinc-400 hover:bg-fill hover:text-white"
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </div>

            {menuOpenId === space.id && !isEditing && (
              <div role="menu" aria-label={`Options for ${space.name}`} onKeyDown={handleMenuKeyDown} className="mb-1 ml-2 space-y-0.5 rounded-lg border border-line bg-surface-2 p-1.5">
                <Button variant="ghost" role="menuitem"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditingId(space.id);
                    setEditingMode("rename");
                    setEditValue(space.name);
                    setConfirmingDeleteId(null);
                  }}
                  className="h-auto w-full justify-start whitespace-normal rounded-lg px-2 py-1.5 text-left text-small text-zinc-200 hover:bg-fill hover:text-zinc-300"
                >
                  Rename
                </Button>
                <Button variant="ghost" role="menuitem"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditingId(space.id);
                    setEditingMode("instructions");
                    setEditValue(space.instructions);
                    setConfirmingDeleteId(null);
                  }}
                  className="h-auto w-full justify-start whitespace-normal rounded-lg px-2 py-1.5 text-left text-small text-zinc-200 hover:bg-fill hover:text-zinc-300"
                >
                  Instructions…
                </Button>
                <Button variant="ghost" role="menuitem"
                  type="button"
                  disabled={busy || !activeConversationId}
                  title={
                    activeConversationId
                      ? "Move the open chat into this Space"
                      : "Open a chat first"
                  }
                  onClick={() =>
                    run(async () => {
                      await onMoveCurrentChat(space.id);
                      setMenuOpenId(null);
                    })
                  }
                  className="h-auto w-full justify-start whitespace-normal rounded-lg px-2 py-1.5 text-left text-small text-zinc-200 hover:bg-fill hover:text-zinc-300"
                >
                  Move current chat here
                </Button>
                {activeConversationSpaceId === space.id && (
                  <Button variant="ghost" role="menuitem"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await onRemoveCurrentChat(space.id);
                        setMenuOpenId(null);
                      })
                    }
                    className="h-auto w-full justify-start whitespace-normal rounded-lg px-2 py-1.5 text-left text-small text-zinc-200 hover:bg-fill hover:text-zinc-300"
                  >
                    Remove current chat from this Space
                  </Button>
                )}
                <Button variant="ghost" role="menuitem"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (confirmingDeleteId === space.id) {
                      void run(async () => {
                        await onDeleteSpace(space.id);
                        setConfirmingDeleteId(null);
                        setMenuOpenId(null);
                      });
                    } else {
                      setConfirmingDeleteId(space.id);
                    }
                  }}
                  className="h-auto w-full justify-start whitespace-normal rounded-lg px-2 py-1.5 text-left text-small text-red-300 hover:bg-red-500/10 hover:text-red-300"
                >
                  {confirmingDeleteId === space.id
                    ? "Delete this Space? Tap again to confirm"
                    : "Delete Space"}
                </Button>
              </div>
            )}

            {isEditing && (
              <div className="mb-1 ml-2 space-y-2 rounded-lg border border-line bg-surface-2 p-2">
                <p className="text-small font-medium text-zinc-300">
                  {editingMode === "rename"
                    ? "Rename Space"
                    : "Instructions for every chat in this Space"}
                </p>
                <label htmlFor="space-edit-field" className="sr-only">
                  {editingMode === "rename"
                    ? "Rename Space"
                    : "Instructions for every chat in this Space"}
                </label>
                {editingMode === "rename" ? (
                  <TextInput
                    id="space-edit-field"
                    value={editValue}
                    onChange={(event) => setEditValue(event.target.value)}
                    maxLength={80}
                    autoFocus
                    className="h-9 px-2.5"
                  />
                ) : (
                  <textarea
                    id="space-edit-field"
                    value={editValue}
                    onChange={(event) => setEditValue(event.target.value)}
                    maxLength={4000}
                    rows={3}
                    autoFocus
                    placeholder="e.g. Answer in short bullets. Always cite the source document."
                    className="w-full resize-y rounded-lg border border-line bg-chat-canvas px-2.5 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-400 focus:border-gold/40"
                  />
                )}
                <div className="flex gap-2">
                  <Button size="sm"
                    type="button"
                    disabled={busy || !editValue.trim()}
                    onClick={() => void saveEdit(space)}
                   
                  >
                    Save
                  </Button>
                  <Button variant="outline" size="sm"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditingId(null);
                      setEditingMode(null);
                    }}
                   
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {activeSpace && (
        <div
          aria-label={`Active Space ${activeSpace.name}`}
          className="mb-1 ml-2 mt-2 space-y-1.5 rounded-lg border border-gold/20 bg-gold/10 p-2.5"
        >
          <p className="text-small font-semibold text-zinc-100">
            In Space: {activeSpace.name}
            <span className="ml-1.5 font-normal text-zinc-400">
              {activeSpace.conversationCount}{" "}
              {activeSpace.conversationCount === 1 ? "chat" : "chats"}
            </span>
          </p>
          {activeSpace.instructions ? (
            <p
              title={activeSpace.instructions}
              className="line-clamp-4 whitespace-pre-wrap break-words text-micro leading-4 text-zinc-400"
            >
              {activeSpace.instructions}
            </p>
          ) : (
            <p className="text-micro leading-4 text-zinc-400">
              No shared instructions yet.
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-0.5">
            <Button variant="link"
              type="button"
              disabled={busy}
              onClick={() => {
                setEditingId(activeSpace.id);
                setEditingMode("instructions");
                setEditValue(activeSpace.instructions);
                setMenuOpenId(null);
                setConfirmingDeleteId(null);
              }}
              className="h-auto px-0"
            >
              {activeSpace.instructions
                ? "Edit instructions…"
                : "Add instructions…"}
            </Button>
            <Button variant="ghost"
              type="button"
              onClick={() => onSelectSpace(null)}
              className="text-micro text-zinc-400 hover:text-zinc-200"
            >
              Show all chats
            </Button>
          </div>
          <div className="pt-0.5">
            <p className="eyebrow text-zinc-400">
              Documents
            </p>
            {spaceDocuments.length > 0 ? (
              <ul className="mt-1 space-y-1">
                {spaceDocuments.map((doc) => (
                  <li
                    key={doc.id}
                    className="flex items-center gap-2 text-micro leading-4 text-zinc-400"
                  >
                    <span
                      className="min-w-0 flex-1 truncate"
                      title={doc.title}
                    >
                      {doc.title}
                    </span>
                    {doc.status !== "ready" && (
                      <span className="shrink-0 text-zinc-400">
                        {doc.status}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-micro leading-4 text-zinc-400">
                No documents in this Space yet.
              </p>
            )}
            <p className="mt-1.5 text-micro leading-4 text-zinc-400">
              Add or remove documents in Settings → Chat with your
              documents.
            </p>
          </div>
        </div>
      )}

      {formOpen && (
        <div className="mb-1 ml-2 mt-1 space-y-2 rounded-lg border border-line bg-surface-2 p-2">
          <label
            htmlFor="new-space-name"
            className="block text-small font-medium text-zinc-300"
          >
            Space name
          </label>
          <TextInput
            id="new-space-name"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="Space name"
            maxLength={80}
            autoFocus
            className="h-9 px-2.5"
          />
          <label
            htmlFor="new-space-instructions"
            className="block text-small font-medium text-zinc-300"
          >
            Shared instructions (optional)
          </label>
          <textarea
            id="new-space-instructions"
            value={newInstructions}
            onChange={(event) => setNewInstructions(event.target.value)}
            placeholder="Shared instructions (optional) — e.g. Answer in short bullets."
            maxLength={4000}
            rows={2}
            className="w-full resize-y rounded-lg border border-line bg-chat-canvas px-2.5 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-400 focus:border-gold/40"
          />
          <div className="flex gap-2">
            <Button size="sm"
              type="button"
              disabled={busy || !newName.trim()}
              onClick={() => void saveNew()}
             
            >
              Create Space
            </Button>
            <Button variant="outline" size="sm"
              type="button"
              disabled={busy}
              onClick={() => setFormOpen(false)}
             
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="px-2 pt-1 text-small text-red-300">{error}</p>}
    </div>
  );
}
