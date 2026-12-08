"use client";

import Image from "next/image";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Plus,
  Search,
  MessageSquare,
  PanelLeft,
  Pin,
  Sparkles,
} from "lucide-react";
import {
  isOrganizationUnlocked,
  normalizeFolderName,
  normalizeTags,
  searchChats,
  type OrganizableConversation,
} from "@/lib/chat-organization";
import FolderChips from "./FolderChips";
import SidebarFooter from "./SidebarFooter";
import SidebarSearch from "./SidebarSearch";
import SpacesSection, { type SpaceDocument } from "./SpacesSection";
import PersonalisePanel from "../personalisation/PersonalisePanel";
import ThreadRow, { type SidebarThread } from "./ThreadRow";
import type { Space } from "@/lib/chat/spaces-api";

/**
 * Chat sidebar shell (P1 split): state, keyboard shortcuts, search
 * + folder/tag filtering, date grouping. Rendering lives in
 * ThreadRow (rows), SidebarSearch, FolderChips and SidebarFooter
 * (footer + usage chip). No behaviour changed.
 */

interface ChatSidebarProps {
  threads?: SidebarThread[];
  activeThread?: string;
  /**
   * P5 #7: bumps after every successful send (ChatLayout owns the
   * counter). The footer key is `activeThread:nonce`, so the usage
   * chip refetches after a send in the same thread, not only on a
   * thread switch. Defaults to 0 — the key is just `thread:0`.
   */
  usageRefreshNonce?: number;
  onSelectThread?: (id: string) => void;
  onNewThread?: () => void;
  onRenameThread?: (id: string, title: string) => void;
  onDeleteThread?: (id: string) => void;
  onTogglePin?: (id: string) => void;
  onSetFolder?: (id: string, folder: string | null) => void;
  onSetTags?: (id: string, tags: string[]) => void;
  hasMoreThreads?: boolean;
  loadingMoreThreads?: boolean;
  /**
   * Q1-2: true until the first conversation-list fetch resolves.
   * While true the sidebar shows a skeleton instead of the "No
   * chats yet" empty state — an empty list before the first
   * resolve proves nothing about the account.
   */
  conversationsLoading?: boolean;
  onLoadMoreThreads?: () => void;
  onCollapse?: (collapsed: boolean) => void;
  onOpenSettings?: () => void;
  onOpenAccount?: () => void;
  /** Download all listed chats as a .zip (Wave 1 feature 2). */
  onExportAllChats?: () => void;
  /**
   * P1-4: fired when Personalise → Clear wipes the signal store,
   * so ChatLayout can bump the ranking invalidation and the
   * on-screen home chips re-rank immediately. The panel lives here;
   * the chips live in ChatLayout.
   */
  onPersonalisationCleared?: () => void;
  /**
   * F-P1-1: loaded chat count from ChatLayout (list + chip-only
   * metas), passed straight to the Personalise panel. Undefined
   * while the list is still loading — unknown, not zero — so the
   * panel only hides its labels once 0 chats is a resolved fact.
   */
  personalisationChatCount?: number;
  /** True while the export is being assembled. */
  exportingAllChats?: boolean;
  /** Spaces (Wave 2): list, active filter, and handlers. */
  spaces?: Space[];
  activeSpaceId?: string | null;
  /** Thread ids in the active Space; null = no Space filter. */
  spaceFilteredThreadIds?: Set<string> | null;
  onSelectSpace?: (id: string | null) => void;
  onCreateSpace?: (input: {
    name: string;
    instructions?: string;
  }) => Promise<void>;
  onRenameSpace?: (id: string, name: string) => Promise<void>;
  onUpdateSpaceInstructions?: (id: string, instructions: string) => Promise<void>;
  onDeleteSpace?: (id: string) => Promise<void>;
  onMoveCurrentChatToSpace?: (spaceId: string) => Promise<void>;
  onRemoveCurrentChatFromSpace?: (spaceId: string) => Promise<void>;
  /** Space the open conversation belongs to (null = none). */
  activeConversationSpaceId?: string | null;
  /**
   * I-24: the active Space's documents, fed by ChatLayout (one
   * list load per sign-in, client-side filtered). Empty while no
   * Space is active or the Space has no documents — the card
   * shows its empty state, never a faked list.
   */
  spaceDocuments?: SpaceDocument[];
  userName?: string;
  plan?: string;
  syncLabel?: string;
  syncTone?: "ok" | "warn" | "idle";
  /**
   * P6 #11: hide the collapse toggle. The mobile drawer renders a
   * second ChatSidebar whose collapse would shrink it to 68px
   * inside the 288px drawer — it cannot work there (it opens a
   * desktop sidebar), so the drawer instance passes this.
   */
  hideCollapse?: boolean;
}

const GROUP_ORDER = [
  "Today",
  "Yesterday",
  "Previous 7 days",
  "Previous 30 days",
  "Older",
];

// A6 item 35 (a): a page load that has not settled after this long
// is stuck, not merely slow — the sidebar says so instead of
// leaving a dead "Loading more chats…" button with no explanation.
// The flag itself lives in ChatLayout (a hung fetch there is what
// sticks it; see the report) — this only surfaces the stuck state.
const LOAD_MORE_STUCK_MS = 15_000;

function getDayStart(date: Date) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  ).getTime();
}

function groupLabel(date: Date, now: Date): string {
  const days = Math.floor(
    (getDayStart(now) - getDayStart(date)) / 86_400_000
  );

  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= 7) return "Previous 7 days";
  if (days <= 30) return "Previous 30 days";

  return "Older";
}

function getThreadDate(thread: SidebarThread, now: Date) {
  if (!thread.updatedAt) return now;

  const date = new Date(thread.updatedAt);
  return Number.isNaN(date.getTime()) ? now : date;
}

function ChatSidebar({
  threads = [],
  activeThread = "",
  usageRefreshNonce = 0,
  onSelectThread = () => {},
  onNewThread = () => {},
  onRenameThread = () => {},
  onDeleteThread = () => {},
  onTogglePin = () => {},
  onSetFolder = () => {},
  onSetTags = () => {},
  hasMoreThreads = false,
  loadingMoreThreads = false,
  conversationsLoading = false,
  onLoadMoreThreads = () => {},
  onCollapse = () => {},
  onOpenSettings = () => {},
  onOpenAccount = () => {},
  onExportAllChats,
  exportingAllChats = false,
  spaces = [],
  activeSpaceId = null,
  spaceFilteredThreadIds = null,
  onSelectSpace = () => {},
  onCreateSpace = async () => {},
  onRenameSpace = async () => {},
  onUpdateSpaceInstructions = async () => {},
  onDeleteSpace = async () => {},
  onMoveCurrentChatToSpace = async () => {},
  onRemoveCurrentChatFromSpace = async () => {},
  activeConversationSpaceId = null,
  spaceDocuments = [],
  userName = "Your account",
  plan = "Free plan",
  syncLabel,
  syncTone,
  hideCollapse = false,
  onPersonalisationCleared,
  personalisationChatCount,
}: ChatSidebarProps) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  // A6 item 35 (a): true once a "load more" has been in flight
  // longer than LOAD_MORE_STUCK_MS — see the effect below.
  const [loadMoreStuck, setLoadMoreStuck] = useState(false);
  // P6 #11: the New-chat shortcut is Cmd+K on macOS, Ctrl+K
  // elsewhere — the kbd hint must match the platform.
  // useSyncExternalStore (not a render-time read, not setState in
  // an effect): the server snapshot is false, so server rendering
  // never mismatches hydration on a Mac.
  const isMac = useSyncExternalStore(
    () => () => {},
    () => /Mac/.test(navigator.platform) || /Mac/.test(navigator.userAgent),
    () => false
  );
  const [menuOpenFor, setMenuOpenFor] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  // Personalisation (P2): the in-chat Personalise control opens the
  // transparency-only panel (own inferred labels + Clear).
  const [personaliseOpen, setPersonaliseOpen] = useState(false);
  // Organization (gated: shown only once the user has 10+ chats).
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [organizingId, setOrganizingId] = useState<string | null>(null);
  const [newFolderValue, setNewFolderValue] = useState("");
  const [tagValue, setTagValue] = useState("");

  const searchRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameCommittedRef = useRef(false);

  const normalizedQuery = query.trim().toLowerCase();

  const toggleCollapse = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      onCollapse(next);
      return next;
    });

    setMenuOpenFor(null);
  }, [onCollapse]);

  const closeMenu = useCallback(() => {
    setMenuOpenFor(null);
  }, []);

  const startRename = useCallback((thread: SidebarThread) => {
    renameCommittedRef.current = false;
    setRenamingId(thread.id);
    setRenameValue(thread.title || "");
    setMenuOpenFor(null);
  }, []);

  const startOrganize = useCallback((thread: SidebarThread) => {
    setOrganizingId(thread.id);
    setNewFolderValue(thread.folder ?? "");
    setTagValue((thread.tags ?? []).join(", "));
    setMenuOpenFor(null);
  }, []);

  const commitFolder = useCallback(
    (thread: SidebarThread, folder: string | null) => {
      onSetFolder(thread.id, folder);
      setNewFolderValue(folder ?? "");
    },
    [onSetFolder]
  );

  const commitTags = useCallback(
    (thread: SidebarThread) => {
      onSetTags(
        thread.id,
        tagValue
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean)
      );
    },
    [onSetTags, tagValue]
  );

  const cancelRename = useCallback(() => {
    renameCommittedRef.current = true;
    setRenamingId(null);
    setRenameValue("");
  }, []);

  const commitRename = useCallback(
    (id: string) => {
      if (renameCommittedRef.current) return;

      renameCommittedRef.current = true;

      const nextTitle = renameValue.trim();

      if (nextTitle) {
        onRenameThread(id, nextTitle);
      }

      setRenamingId(null);
      setRenameValue("");
    },
    [renameValue, onRenameThread]
  );

  useEffect(() => {
    if (!renamingId) return;

    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);

  // A6 item 35 (a): stuck-load watchdog. A load that settles clears
  // the flag (and this timer) via the prop; a load that never
  // settles trips the note after LOAD_MORE_STUCK_MS. The timer is
  // re-armed on every loadingMoreThreads change, so a fresh load
  // never inherits a stale stuck state.
  useEffect(() => {
    if (!loadingMoreThreads) {
      // Microtask setState: react-hooks/set-state-in-effect forbids
      // a synchronous setState in the effect body (same pattern as
      // ChatLayout's bound-cache sync).
      queueMicrotask(() => setLoadMoreStuck(false));
      return;
    }
    const timer = setTimeout(
      () => setLoadMoreStuck(true),
      LOAD_MORE_STUCK_MS
    );
    return () => clearTimeout(timer);
  }, [loadingMoreThreads]);

  useEffect(() => {
    function handleKeyboard(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if (event.key === "Escape") {
        if (renamingId) {
          cancelRename();
        } else {
          closeMenu();
        }
        return;
      }

      if (typing || event.altKey) return;

      const shortcutKey = event.ctrlKey || event.metaKey;

      if (shortcutKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onNewThread();
        closeMenu();
        return;
      }

      if (event.key === "/" && !collapsed) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyboard);

    return () => {
      document.removeEventListener("keydown", handleKeyboard);
    };
  }, [
    cancelRename,
    closeMenu,
    collapsed,
    onNewThread,
    renamingId,
  ]);

  // Full-text search over title, preview, folder, tags and every
  // message body (client-side, over chats already loaded). Folder/tag
  // filters apply on top. When organization is locked (<10 chats)
  // the folder/tag filters are never set, so this is just search.
  const organizationUnlocked = isOrganizationUnlocked(threads.length);
  const folders = useMemo(() => {
    const counts = new Map<string, number>();
    for (const thread of threads) {
      const folder = normalizeFolderName(thread.folder);
      if (folder) counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [threads]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const thread of threads) {
      for (const tag of normalizeTags(thread.tags)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [threads]);

  const { pinned, grouped } = useMemo(() => {
    const now = new Date();

    const searchable = threads.map((thread) => ({
      thread,
      searchable: {
        id: thread.id,
        title: thread.title || "",
        preview: thread.preview || "",
        createdAt:
          thread.updatedAt instanceof Date
            ? thread.updatedAt.toISOString()
            : typeof thread.updatedAt === "string"
              ? thread.updatedAt
              : now.toISOString(),
        updatedAt:
          thread.updatedAt instanceof Date
            ? thread.updatedAt.toISOString()
            : typeof thread.updatedAt === "string"
              ? thread.updatedAt
              : now.toISOString(),
        pinned: thread.pinned,
        folder: thread.folder ?? null,
        tags: thread.tags ?? [],
        messages: (thread.messages ?? []).map((message) => ({
          id: "",
          role: "user" as const,
          content: message.content,
        })),
      } satisfies OrganizableConversation,
    }));

    const matched = searchChats(
      searchable.map((entry) => entry.searchable),
      {
        query: normalizedQuery,
        // folderFilter: null = any folder; "" = no folder; name = that folder.
        folder:
          folderFilter === null
            ? undefined
            : folderFilter === ""
              ? null
              : folderFilter,
        tags: tagFilter ? [tagFilter] : [],
      }
    );

    const matchedIds = new Set(matched.map((entry) => entry.id));
    let filtered = searchable
      .filter((entry) => matchedIds.has(entry.thread.id))
      .map((entry) => entry.thread);

    // Space filter (Wave 2): when a Space is active, show only its
    // chats. ChatLayout computes the id set from the membership map.
    // A6 item 35: the filter must never hide the OPEN chat — a Space
    // with 0 chats emptied the sidebar even with a chat open, because
    // the set was empty and every thread was dropped. The open chat
    // always stays visible; the filter only hides the other chats.
    if (spaceFilteredThreadIds) {
      filtered = filtered.filter(
        (thread) =>
          spaceFilteredThreadIds.has(thread.id) ||
          thread.id === activeThread
      );
    }

    const pinnedThreads = filtered.filter((thread) => thread.pinned);
    const regularThreads = filtered.filter((thread) => !thread.pinned);

    const buckets = new Map<string, SidebarThread[]>();

    for (const thread of regularThreads) {
      const label = groupLabel(getThreadDate(thread, now), now);

      if (!buckets.has(label)) {
        buckets.set(label, []);
      }

      buckets.get(label)!.push(thread);
    }

    const groupedThreads = GROUP_ORDER
      .filter((label) => buckets.has(label))
      .map((label) => ({
        label,
        items: buckets.get(label)!,
      }));

    return {
      pinned: pinnedThreads,
      grouped: groupedThreads,
    };
  }, [threads, normalizedQuery, folderFilter, tagFilter, spaceFilteredThreadIds, activeThread]);

  const hasThreads = threads.length > 0;
  const hasResults = pinned.length > 0 || grouped.length > 0;

  // A6 item 35 (a): the "Show more chats" button used to live only
  // inside the hasResults branch, so a Space/search filter that
  // emptied the list removed pagination entirely — the user could
  // not load more chats while filtered. It is built once here and
  // rendered in both the results branch and the "No matching chats"
  // branch, so pagination stays reachable whenever more chats exist.
  const loadMoreSection = hasMoreThreads ? (
    <div>
      <button
        type="button"
        onClick={onLoadMoreThreads}
        disabled={loadingMoreThreads}
        className="
          w-full rounded-xl border border-[#2A2A2E]
          bg-[#151518] px-3 py-2.5 text-xs font-medium
          text-zinc-400 transition
          hover:border-[#D4AF37]/30 hover:text-zinc-200
          disabled:opacity-50
        "
      >
        {loadingMoreThreads ? "Loading more chats…" : "Show more chats"}
      </button>
      {loadMoreStuck && (
        <p className="mt-2 px-1 text-[11px] leading-4 text-zinc-500">
          Still loading — this is taking longer than usual. Check your
          connection; the button enables again once the load finishes.
        </p>
      )}
    </div>
  ) : null;

  // A6 item 35 (a): the active Space shown in the "No matching
  // chats" copy, so the empty-filter state names the filter.
  const activeSpace = spaces.find((space) => space.id === activeSpaceId);

  const renderThread = (thread: SidebarThread) => (
    <ThreadRow
      key={thread.id}
      thread={thread}
      active={thread.id === activeThread}
      collapsed={collapsed}
      renaming={renamingId === thread.id}
      renameValue={renameValue}
      menuOpen={menuOpenFor === thread.id}
      organizing={organizingId === thread.id}
      organizationUnlocked={organizationUnlocked}
      folders={folders}
      newFolderValue={newFolderValue}
      tagValue={tagValue}
      renameInputRef={renameInputRef}
      onSelect={onSelectThread}
      onToggleMenu={(id) =>
        setMenuOpenFor(menuOpenFor === id ? null : id)
      }
      onCloseMenu={closeMenu}
      onTogglePin={onTogglePin}
      onStartRename={startRename}
      onStartOrganize={startOrganize}
      onDelete={onDeleteThread}
      onRenameChange={setRenameValue}
      onCommitRename={commitRename}
      onCancelRename={cancelRename}
      onNewFolderChange={setNewFolderValue}
      onTagChange={setTagValue}
      onCommitFolder={commitFolder}
      onCommitTags={commitTags}
      onCloseOrganize={() => setOrganizingId(null)}
    />
  );

  return (
    <aside
      aria-label="Chat sidebar"
      className={`
        relative flex h-full min-h-0 min-w-0
        shrink-0 flex-col overflow-hidden
        border-r border-[#D4AF37]/15
        bg-[#1D1D20] text-white
        transition-[width] duration-200 ease-in-out
        ${
          collapsed
            ? "w-[68px]"
            : "w-full"
        }
      `}
    >
      <div className="shrink-0 px-3 pt-3">
        <div className="flex items-center justify-between px-1 pb-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className="
                relative flex h-9 w-9 shrink-0
                items-center justify-center
                overflow-hidden rounded-xl
                border border-[#D4AF37]/20
                bg-[#101011]
              "
            >
              <Image
                src="/logo.png"
                alt="ANVIX AI"
                width={36}
                height={36}
                className="h-9 w-9 object-contain"
                priority
              />
            </div>

            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-[14px] font-bold tracking-[0.04em] text-[#F2CA50]">
                  ANVIX AI
                </p>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <p className="text-[10px] text-zinc-500">
                    AI workspace
                  </p>
                </div>
              </div>
            )}
          </div>

          {!hideCollapse && (
            <button
              type="button"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={toggleCollapse}
              className="
              tap-target
              flex h-11 w-11 shrink-0 items-center
              justify-center rounded-xl border border-white/[0.06]
              bg-white/[0.02] text-zinc-400
              transition hover:border-[#D4AF37]/30
              hover:bg-[#27272A] hover:text-zinc-100
              focus-visible:outline-none
              focus-visible:ring-1
              focus-visible:ring-[#D4AF37]/60
            "
            >
              <PanelLeft
                className={`h-5 w-5 transition-transform ${
                  collapsed ? "rotate-180" : ""
                }`}
              />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onNewThread}
          aria-label="New chat"
          title={collapsed ? "New chat" : undefined}
          className={`
            group/new flex w-full items-center gap-3
            rounded-xl border border-[#3F3F46]
            bg-[#202023] px-3 py-2.5
            text-left transition-colors
            hover:border-[#D4AF37]/35 hover:bg-[#27272A]
            focus-visible:outline-none
            focus-visible:ring-1
            focus-visible:ring-[#D4AF37]/60
            ${collapsed ? "justify-center px-0" : ""}
          `}
        >
          <span
            className="
              flex h-7 w-7 shrink-0 items-center
              justify-center rounded-lg bg-[#D4AF37]
              text-black transition-transform
              group-hover/new:scale-105
            "
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
          </span>

          {!collapsed && (
            <>
              <span className="flex-1 text-sm font-medium text-zinc-200">
                New chat
              </span>
              <kbd className="hidden rounded-md border border-zinc-700/80 bg-[#151518] px-1.5 py-0.5 text-[9px] text-zinc-500 sm:block">
                {isMac ? "⌘K" : "Ctrl K"}
              </kbd>
            </>
          )}
        </button>

        {!collapsed && (
          <div className="mt-3">
            <SidebarSearch
              query={query}
              onQueryChange={setQuery}
              inputRef={searchRef}
            />
          </div>
        )}

        {!collapsed && (
          <>
            <FolderChips
              organizationUnlocked={organizationUnlocked}
              threadCount={threads.length}
              folders={folders}
              allTags={allTags}
              folderFilter={folderFilter}
              tagFilter={tagFilter}
              onFolderFilter={setFolderFilter}
              onTagFilter={setTagFilter}
              onClearFilters={() => {
                setFolderFilter(null);
                setTagFilter(null);
              }}
            />

            <SpacesSection
              spaces={spaces}
              activeSpaceId={activeSpaceId}
              activeConversationId={activeThread || null}
              activeConversationSpaceId={activeConversationSpaceId}
              spaceDocuments={spaceDocuments}
              onSelectSpace={onSelectSpace}
              onCreateSpace={onCreateSpace}
              onRenameSpace={onRenameSpace}
              onUpdateInstructions={onUpdateSpaceInstructions}
              onDeleteSpace={onDeleteSpace}
              onMoveCurrentChat={onMoveCurrentChatToSpace}
              onRemoveCurrentChat={onRemoveCurrentChatFromSpace}
            />
          </>
        )}
      </div>

      {!collapsed && (
        <div
          className="
            min-h-0 flex-1 overflow-y-auto
            overscroll-contain px-3 pb-4 pt-5
            [scrollbar-color:#3f3f46_transparent]
            [scrollbar-width:thin]
          "
        >
          {hasThreads && hasResults ? (
            <div className="space-y-5">
              {pinned.length > 0 && (
                <section aria-label="Pinned conversations">
                  <p className="mb-2 flex items-center gap-2 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                    <Pin className="h-3 w-3 text-[#D4AF37]/70" />
                    Pinned
                  </p>
                  <div className="space-y-1">
                    {pinned.map(renderThread)}
                  </div>
                </section>
              )}

              {grouped.map(({ label, items }) => (
                <section key={label} aria-label={label}>
                  <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                    {label}
                  </p>
                  <div className="space-y-1">
                    {items.map(renderThread)}
                  </div>
                </section>
              ))}

              {loadMoreSection}
            </div>
          ) : hasThreads ? (
            <div className="px-2 py-12 text-center">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-800 bg-[#151518]">
                <Search className="h-4 w-4 text-zinc-500" />
              </div>
              <p className="mt-3 text-xs font-medium text-zinc-400">
                {activeSpace
                  ? `No chats in “${activeSpace.name}” yet`
                  : "No matching chats"}
              </p>
              <p className="mt-1 text-[10px] leading-4 text-zinc-500">
                {activeSpace
                  ? "This Space has no chats yet — open a chat and move it here, or clear the filter to see all chats."
                  : `Search covers titles and message text in loaded chats
                — open a chat once to include its messages.
                Try another term or clear the filters.`}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setFolderFilter(null);
                  setTagFilter(null);
                  // A6 item 35: the old clear left the Space filter
                  // on — the list stayed empty with no way out from
                  // this branch except re-tapping the Space row.
                  onSelectSpace(null);
                }}
                className="mt-3 text-[11px] font-medium text-[#D4AF37] hover:text-yellow-300"
              >
                Clear search &amp; filters
              </button>
              {loadMoreSection && (
                <div className="mt-4 text-left">{loadMoreSection}</div>
              )}
            </div>
          ) : conversationsLoading ? (
            // Q1-2: the first list fetch has not resolved yet — a
            // skeleton, never the empty state. The empty state
            // below renders only after a resolved empty list.
            <div
              role="status"
              aria-label="Loading chats"
              className="space-y-2 px-1 py-1"
            >
              {[0, 1, 2, 3, 4].map((row) => (
                <div
                  key={row}
                  className="h-12 animate-pulse rounded-xl bg-white/[0.03]"
                />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.06] bg-[#151518] px-3 py-5 text-center">
              <div className="relative mx-auto flex h-24 w-24 items-center justify-center">
                <svg
                  viewBox="0 0 80 80"
                  aria-hidden="true"
                  className="absolute inset-0 h-full w-full"
                >
                  <circle
                    cx="40"
                    cy="40"
                    r="38"
                    fill="none"
                    stroke="#D4AF37"
                    strokeOpacity="0.2"
                    strokeDasharray="2 5"
                  />
                  <circle
                    cx="40"
                    cy="40"
                    r="29"
                    fill="none"
                    stroke="#FFFFFF"
                    strokeOpacity="0.08"
                  />
                  <ellipse
                    cx="40"
                    cy="40"
                    rx="38"
                    ry="15"
                    fill="none"
                    stroke="#D4AF37"
                    strokeOpacity="0.25"
                    transform="rotate(-25 40 40)"
                  />
                  <circle
                    cx="68"
                    cy="24"
                    r="2"
                    fill="#D4AF37"
                    fillOpacity="0.6"
                  />
                  <circle
                    cx="14"
                    cy="56"
                    r="1.5"
                    fill="#FFFFFF"
                    fillOpacity="0.3"
                  />
                </svg>
                <div className="relative z-10 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#D4AF37]/15 bg-[#D4AF37]/[0.04]">
                  <Sparkles className="h-6 w-6 text-[#D4AF37]/80" />
                </div>
              </div>
              <p className="mt-3 text-sm font-medium text-zinc-300">
                No chats yet
              </p>
              <p className="mx-auto mt-1 max-w-[190px] text-[11px] leading-4 text-zinc-500">
                Start a new chat to see it here.
              </p>
              <button
                type="button"
                onClick={onNewThread}
                className="
                  mt-4 inline-flex items-center gap-1.5
                  rounded-lg border border-[#D4AF37]/20
                  bg-[#D4AF37]/[0.05] px-3 py-2
                  text-[11px] font-medium text-[#D4AF37]
                  transition hover:bg-[#D4AF37]/[0.10]
                "
              >
                <Plus className="h-3.5 w-3.5" />
                Start a chat
              </button>
            </div>
          )}
        </div>
      )}

      {collapsed && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-5">
          <div className="flex flex-col items-center gap-2">
            {threads.slice(0, 5).map((thread) => {
              const active = thread.id === activeThread;

              return (
                <button
                  key={thread.id}
                  type="button"
                  title={thread.title || "Conversation"}
                  aria-label={`Open ${thread.title || "conversation"}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelectThread(thread.id)}
                  className={`
                    tap-target
                    relative flex h-10 w-10 items-center
                    justify-center rounded-xl transition
                    ${
                      active
                        ? "bg-[#292821] text-[#D4AF37]"
                        : "text-zinc-500 hover:bg-[#27272A] hover:text-zinc-300"
                    }
                  `}
                >
                  {active && (
                    <span className="absolute bottom-2 left-0 top-2 w-[2px] rounded-full bg-[#D4AF37]" />
                  )}
                  <MessageSquare className="h-4 w-4" />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Personalisation (P2): a subtle row above the footer — the
          in-chat Personalise entry point. It opens the
          transparency-only panel (own labels + Clear), never a
          settings page and never a form. Icon-only when collapsed. */}
      <div className="shrink-0 px-3 pb-2">
        <button
          type="button"
          onClick={() => setPersonaliseOpen(true)}
          aria-label="Personalise — why am I seeing these suggestions?"
          title={collapsed ? "Personalise" : undefined}
          className={`
            flex w-full items-center gap-2.5
            rounded-xl border border-white/[0.06]
            bg-white/[0.02] px-3 py-2
            text-left transition-colors
            hover:border-[#D4AF37]/30 hover:bg-[#27272A]
            focus-visible:outline-none
            focus-visible:ring-1
            focus-visible:ring-[#D4AF37]/60
            ${collapsed ? "justify-center px-0" : ""}
          `}
        >
          <Sparkles
            className="h-4 w-4 shrink-0 text-[#D4AF37]/80"
            aria-hidden="true"
          />
          {!collapsed && (
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-xs font-medium text-zinc-300">
                Personalise
              </span>
              <span className="truncate text-[10px] text-zinc-500">
                Why am I seeing this?
              </span>
            </span>
          )}
        </button>
      </div>

      <SidebarFooter
        collapsed={collapsed}
        userName={userName}
        plan={plan}
        syncLabel={syncLabel}
        syncTone={syncTone}
        usageRefreshKey={`${activeThread}:${usageRefreshNonce}`}
        usageRefreshNonce={usageRefreshNonce}
        onOpenSettings={onOpenSettings}
        onOpenAccount={onOpenAccount}
        onExportAllChats={onExportAllChats}
        exportingAllChats={exportingAllChats}
      />
      <PersonalisePanel
        open={personaliseOpen}
        onClose={() => setPersonaliseOpen(false)}
        onClear={onPersonalisationCleared}
        chatCount={personalisationChatCount}
      />
    </aside>
  );
}

export default memo(ChatSidebar);
