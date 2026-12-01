"use client";

import { ORGANIZATION_MIN_CHATS } from "@/lib/chat-organization";
import type { FolderCount } from "./ThreadRow";

/**
 * Sidebar folder/tag filters — extracted render-only from ChatSidebar
 * (P1 split). Filter state still lives in ChatSidebar; this only
 * renders the chips and the locked-gate hint. No behaviour changed.
 * Gate stays at 10 chats (D4: keep, per plan recommendation).
 */

interface FolderChipsProps {
  organizationUnlocked: boolean;
  threadCount: number;
  folders: FolderCount[];
  allTags: FolderCount[];
  folderFilter: string | null;
  tagFilter: string | null;
  onFolderFilter: (folder: string | null) => void;
  onTagFilter: (tag: string | null) => void;
  onClearFilters: () => void;
}

function chipClass(active: boolean) {
  return `
    rounded-full border px-2.5 py-1 text-[11px]
    font-medium transition-colors
    ${
      active
        ? "border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E9C96B]"
        : "border-zinc-700 text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
    }
  `;
}

export default function FolderChips({
  organizationUnlocked,
  threadCount,
  folders,
  allTags,
  folderFilter,
  tagFilter,
  onFolderFilter,
  onTagFilter,
  onClearFilters,
}: FolderChipsProps) {
  if (!organizationUnlocked) {
    if (threadCount === 0) return null;

    return (
      <p className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px] leading-5 text-zinc-500">
        Folders &amp; tags unlock once you have{" "}
        {ORGANIZATION_MIN_CHATS}+ chats — you have {threadCount}.
      </p>
    );
  }

  return (
    <div className="mt-3">
      <p className="px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
        Folders
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        <button
          type="button"
          onClick={onClearFilters}
          aria-pressed={folderFilter === null && tagFilter === null}
          className={chipClass(folderFilter === null && tagFilter === null)}
        >
          All chats
        </button>
        {folders.map((folder) => (
          <button
            key={folder.name}
            type="button"
            onClick={() => onFolderFilter(folder.name)}
            aria-pressed={folderFilter === folder.name}
            className={chipClass(folderFilter === folder.name)}
          >
            {folder.name} ({folder.count})
          </button>
        ))}
        <button
          type="button"
          onClick={() => onFolderFilter("")}
          aria-pressed={folderFilter === ""}
          className={chipClass(folderFilter === "")}
        >
          No folder
        </button>
      </div>

      {allTags.length > 0 && (
        <>
          <p className="mt-2.5 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Tags
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {allTags.map((tag) => (
              <button
                key={tag.name}
                type="button"
                onClick={() =>
                  onTagFilter(tagFilter === tag.name ? null : tag.name)
                }
                aria-pressed={tagFilter === tag.name}
                className={chipClass(tagFilter === tag.name)}
              >
                #{tag.name} ({tag.count})
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
