"use client";

import { useState } from "react";
import type { RefObject } from "react";
import {
  Folder,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  Tag,
  Trash2,
} from "lucide-react";

/**
 * One sidebar thread row — extracted render-only from ChatSidebar
 * (P1 split). All state lives in ChatSidebar; this component only
 * renders the row, its options menu, the rename input and the
 * organize (folder/tags) panel. No behaviour changed.
 */

export interface SidebarThread {
  id: string;
  title: string;
  preview: string;
  updatedAt?: string | number | Date;
  pinned?: boolean;
  folder?: string | null;
  tags?: string[];
  messages?: { content: string }[];
}

export interface FolderCount {
  name: string;
  count: number;
}

interface ThreadRowProps {
  thread: SidebarThread;
  active: boolean;
  collapsed: boolean;
  renaming: boolean;
  renameValue: string;
  menuOpen: boolean;
  organizing: boolean;
  organizationUnlocked: boolean;
  folders: FolderCount[];
  newFolderValue: string;
  tagValue: string;
  renameInputRef: RefObject<HTMLInputElement | null>;
  onSelect: (id: string) => void;
  onToggleMenu: (id: string) => void;
  onCloseMenu: () => void;
  onTogglePin: (id: string) => void;
  onStartRename: (thread: SidebarThread) => void;
  onStartOrganize: (thread: SidebarThread) => void;
  onDelete: (id: string) => void;
  onRenameChange: (value: string) => void;
  onCommitRename: (id: string) => void;
  onCancelRename: () => void;
  onNewFolderChange: (value: string) => void;
  onTagChange: (value: string) => void;
  onCommitFolder: (thread: SidebarThread, folder: string | null) => void;
  onCommitTags: (thread: SidebarThread) => void;
  onCloseOrganize: () => void;
}

export default function ThreadRow({
  thread,
  active,
  collapsed,
  renaming,
  renameValue,
  menuOpen,
  organizing,
  organizationUnlocked,
  folders,
  newFolderValue,
  tagValue,
  renameInputRef,
  onSelect,
  onToggleMenu,
  onCloseMenu,
  onTogglePin,
  onStartRename,
  onStartOrganize,
  onDelete,
  onRenameChange,
  onCommitRename,
  onCancelRename,
  onNewFolderChange,
  onTagChange,
  onCommitFolder,
  onCommitTags,
  onCloseOrganize,
}: ThreadRowProps) {
  const title = thread.title || "New conversation";

  // P5 #6: delete is a two-tap inline confirm — first tap arms it,
  // second tap deletes. No dialog component; the menu closing
  // disarms it, so a reopened menu never starts armed.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // The menu closing disarms the confirm, so a reopened menu never
  // starts armed — render-time state adjustment, the same pattern
  // ChatInput uses for seedPrompt.
  if (!menuOpen && confirmingDelete) {
    setConfirmingDelete(false);
  }

  return (
    <div className="group/thread relative">
      <button
        type="button"
        onClick={() => {
          if (renaming) return;
          onSelect(thread.id);
          onCloseMenu();
        }}
        aria-current={active ? "page" : undefined}
        title={collapsed ? title : undefined}
        className={`
          relative flex w-full items-start gap-2.5
          rounded-xl py-2.5 pl-3 pr-9 text-left
          transition-colors duration-150
          focus-visible:outline-none
          focus-visible:ring-1
          focus-visible:ring-[#D4AF37]/60
          ${
            active
              ? "bg-[#292821] text-white shadow-[inset_0_0_0_1px_rgba(212,175,55,0.10)]"
              : "text-zinc-400 hover:bg-[#222225] hover:text-zinc-200"
          }
        `}
      >
        {active && (
          <span
            aria-hidden="true"
            className="
              absolute bottom-2 left-0 top-2
              w-[3px] rounded-r-full bg-[#D4AF37]
            "
          />
        )}

        <MessageSquare
          className={`
            mt-0.5 h-4 w-4 shrink-0
            ${
              active
                ? "text-[#D4AF37]"
                : "text-zinc-500 group-hover/thread:text-zinc-400"
            }
          `}
          aria-hidden="true"
        />

        {!collapsed && (
          <div className="min-w-0 flex-1">
            {renaming ? (
              <input
                ref={renameInputRef}
                value={renameValue}
                maxLength={120}
                aria-label="Rename conversation"
                onChange={(event) =>
                  onRenameChange(event.target.value)
                }
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.stopPropagation();
                    onCommitRename(thread.id);
                  }

                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    onCancelRename();
                  }
                }}
                onBlur={() => onCommitRename(thread.id)}
                className="
                  w-full rounded-md border
                  border-[#D4AF37]/40 bg-[#151518]
                  px-2 py-1 text-xs text-zinc-100
                  outline-none focus:border-[#D4AF37]/70
                "
              />
            ) : (
              <>
                <p
                  className={`
                    truncate text-[12px] font-medium
                    ${active ? "text-zinc-100" : "text-zinc-300"}
                  `}
                >
                  {title}
                </p>

                {thread.preview && (
                  <p className="mt-1 line-clamp-2 break-words text-[10px] leading-4 text-zinc-500">
                    {thread.preview}
                  </p>
                )}

                {thread.folder && (
                  <p className="mt-1 flex items-center gap-1 truncate text-[10px] font-medium text-[#D4AF37]/80">
                    <Folder className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{thread.folder}</span>
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </button>

      {!collapsed && !renaming && (
        <button
          type="button"
          aria-label={`Options for ${title}`}
          aria-expanded={menuOpen}
          title="Conversation options"
          onClick={(event) => {
            event.stopPropagation();
            onToggleMenu(thread.id);
          }}
          className={`
            absolute right-1.5 top-2
            flex h-7 w-7 items-center justify-center
            rounded-lg text-zinc-500
            transition-colors
            hover:bg-[#343438] hover:text-zinc-100
            focus-visible:opacity-100
            focus-visible:outline-none
            focus-visible:ring-1
            focus-visible:ring-[#D4AF37]/60
            ${
              menuOpen
                ? "bg-[#343438] text-zinc-100 opacity-100"
                : "opacity-0 group-hover/thread:opacity-100 max-md:opacity-100"
            }
          `}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      )}

      {menuOpen && !collapsed && (
        <>
          <button
            type="button"
            aria-label="Close conversation options"
            onClick={onCloseMenu}
            className="fixed inset-0 z-20 cursor-default"
          />

          <div
            role="menu"
            aria-label="Conversation options"
            className="
              absolute right-1 top-9 z-30 w-40
              overflow-hidden rounded-xl
              border border-[#353539]
              bg-[#202023] p-1
              shadow-[0_12px_36px_rgba(0,0,0,0.55)]
            "
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onTogglePin(thread.id);
                onCloseMenu();
              }}
              className="
                flex w-full items-center gap-2.5
                rounded-lg px-3 py-2 text-left
                text-xs text-zinc-300 transition
                hover:bg-[#303034] hover:text-white
              "
            >
              <Pin className="h-3.5 w-3.5 text-zinc-500" />
              {thread.pinned ? "Unpin chat" : "Pin chat"}
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => onStartRename(thread)}
              className="
                flex w-full items-center gap-2.5
                rounded-lg px-3 py-2 text-left
                text-xs text-zinc-300 transition
                hover:bg-[#303034] hover:text-white
              "
            >
              <Pencil className="h-3.5 w-3.5 text-zinc-500" />
              Rename
            </button>

            {organizationUnlocked && (
              <button
                type="button"
                role="menuitem"
                onClick={() => onStartOrganize(thread)}
                className="
                  flex w-full items-center gap-2.5
                  rounded-lg px-3 py-2 text-left
                  text-xs text-zinc-300 transition
                  hover:bg-[#303034] hover:text-white
                "
              >
                <Folder className="h-3.5 w-3.5 text-zinc-500" />
                Organize (folder / tags)
              </button>
            )}

            <div className="my-1 border-t border-white/[0.06]" />

            {confirmingDelete ? (
              <div className="px-3 py-2" role="group" aria-label="Confirm delete">
                <p className="text-xs font-medium text-zinc-200">
                  Delete this chat?
                </p>
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onDelete(thread.id);
                      onCloseMenu();
                    }}
                    className="
                      flex-1 rounded-lg bg-red-500/90
                      px-2.5 py-1.5 text-xs font-medium
                      text-white transition hover:bg-red-500
                    "
                  >
                    Yes, delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="
                      flex-1 rounded-lg border border-zinc-700
                      px-2.5 py-1.5 text-xs font-medium
                      text-zinc-300 transition hover:bg-zinc-800/70
                    "
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => setConfirmingDelete(true)}
                className="
                  flex w-full items-center gap-2.5
                  rounded-lg px-3 py-2 text-left
                  text-xs text-red-400 transition
                  hover:bg-red-500/10 hover:text-red-300
                "
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete chat
              </button>
            )}
          </div>
        </>
      )}

      {organizing && organizationUnlocked && (
        <div
          className="
            mt-1 rounded-xl border border-[#353539]
            bg-[#202023] p-3
          "
          aria-label={`Organize ${title}`}
        >
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Folder
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => onCommitFolder(thread, null)}
              aria-pressed={!thread.folder}
              className={`
                rounded-full border px-2.5 py-1 text-[11px]
                font-medium transition-colors
                ${
                  !thread.folder
                    ? "border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E9C96B]"
                    : "border-zinc-700 text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                }
              `}
            >
              No folder
            </button>
            {folders.map((folder) => (
              <button
                key={folder.name}
                type="button"
                onClick={() => onCommitFolder(thread, folder.name)}
                aria-pressed={thread.folder === folder.name}
                className={`
                  rounded-full border px-2.5 py-1 text-[11px]
                  font-medium transition-colors
                  ${
                    thread.folder === folder.name
                      ? "border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E9C96B]"
                      : "border-zinc-700 text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                  }
                `}
              >
                {folder.name}
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-1.5">
            <input
              value={newFolderValue}
              onChange={(event) =>
                onNewFolderChange(event.target.value)
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onCommitFolder(thread, newFolderValue);
                }
              }}
              placeholder="New folder name…"
              maxLength={40}
              aria-label="New folder name"
              className="
                min-w-0 flex-1 rounded-lg border
                border-zinc-700 bg-[#151518]
                px-2.5 py-1.5 text-xs text-zinc-200
                outline-none placeholder:text-zinc-500
                focus:border-[#D4AF37]/40
              "
            />
            <button
              type="button"
              onClick={() => onCommitFolder(thread, newFolderValue)}
              className="
                shrink-0 rounded-lg border border-[#D4AF37]/40
                bg-[#D4AF37]/10 px-2.5 py-1.5
                text-xs font-medium text-[#D4AF37]
                transition hover:bg-[#D4AF37]/20
              "
            >
              Move
            </button>
          </div>

          <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Tags
          </p>
          <div className="mt-2 flex gap-1.5">
            <input
              value={tagValue}
              onChange={(event) => onTagChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onCommitTags(thread);
                }
              }}
              placeholder="e.g. dsa, resume"
              aria-label="Tags, comma separated"
              className="
                min-w-0 flex-1 rounded-lg border
                border-zinc-700 bg-[#151518]
                px-2.5 py-1.5 text-xs text-zinc-200
                outline-none placeholder:text-zinc-500
                focus:border-[#D4AF37]/40
              "
            />
            <button
              type="button"
              onClick={() => onCommitTags(thread)}
              className="
                shrink-0 rounded-lg border border-[#D4AF37]/40
                bg-[#D4AF37]/10 px-2.5 py-1.5
                text-xs font-medium text-[#D4AF37]
                transition hover:bg-[#D4AF37]/20
              "
            >
              Save
            </button>
          </div>
          {thread.tags && thread.tags.length > 0 && (
            <p className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-zinc-500">
              <Tag className="h-3 w-3" aria-hidden="true" />
              {thread.tags.join(", ")}
            </p>
          )}

          <button
            type="button"
            onClick={onCloseOrganize}
            className="
              mt-3 w-full rounded-lg border border-zinc-700
              px-2.5 py-1.5 text-xs font-medium
              text-zinc-300 transition hover:bg-zinc-800/70
            "
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}
