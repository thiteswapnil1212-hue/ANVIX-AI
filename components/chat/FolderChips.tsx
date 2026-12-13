"use client";

import { ORGANIZATION_MIN_CHATS } from "@/lib/chat-organization";
import { Button } from "@/components/ui/button";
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
  return `rounded-full border px-2.5 text-xs ${
    active
      ? "border-gold/40 bg-gold/10 text-gold-hover hover:bg-gold/10 hover:text-gold-hover"
      : "border-line text-zinc-400 hover:bg-fill-strong hover:text-zinc-200"
  }`;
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
      <p className="mt-3 rounded-lg border border-line-soft bg-fill-soft px-3 py-2 text-xs leading-5 text-zinc-400">
        Folders &amp; tags unlock once you have{" "}
        {ORGANIZATION_MIN_CHATS}+ chats — you have {threadCount}.
      </p>
    );
  }

  return (
    <div className="mt-3">
      <p className="px-1 text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">
        Folders
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        <Button variant="ghost" size="xs"
          type="button"
          onClick={onClearFilters}
          aria-pressed={folderFilter === null && tagFilter === null}
          className={chipClass(folderFilter === null && tagFilter === null)}
        >
          All chats
        </Button>
        {folders.map((folder) => (
          <Button variant="ghost" size="xs"
            key={folder.name}
            type="button"
            onClick={() => onFolderFilter(folder.name)}
            aria-pressed={folderFilter === folder.name}
            className={chipClass(folderFilter === folder.name)}
          >
            {folder.name} ({folder.count})
          </Button>
        ))}
        <Button variant="ghost" size="xs"
          type="button"
          onClick={() => onFolderFilter("")}
          aria-pressed={folderFilter === ""}
          className={chipClass(folderFilter === "")}
        >
          No folder
        </Button>
      </div>

      {allTags.length > 0 && (
        <>
          <p className="mt-2.5 px-1 text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">
            Tags
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {allTags.map((tag) => (
              <Button variant="ghost" size="xs"
                key={tag.name}
                type="button"
                onClick={() =>
                  onTagFilter(tagFilter === tag.name ? null : tag.name)
                }
                aria-pressed={tagFilter === tag.name}
                className={chipClass(tagFilter === tag.name)}
              >
                #{tag.name} ({tag.count})
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
